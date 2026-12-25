import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile, mkdir, access, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { chromium, webkit } from '@playwright/test'
import { parseHTML } from 'linkedom'
import { pages } from '../site/catalog.mjs'
import { verifyGuideHead, verifyGuideIndexes } from './site-discovery-check.mjs'
import { verifyHeaderReadiness } from './header-readiness-check.mjs'
import { verifyVisualMatrix } from './site-visual-matrix-check.mjs'
import { verifyExpansion } from './site-expansion-check.mjs'
import { verifyTeaching, verifyTeachingReadiness } from './site-teaching-check.mjs'
import legacyAnchors from '../site/legacy-anchors.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, 'site/out')
const artifacts = resolve(root, 'artifacts/site')
await mkdir(artifacts, { recursive: true })
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.png': 'image/png', '.webp': 'image/webp', '.md': 'text/markdown' }
const fileFor = pathname => resolve(output, '.' + (pathname === '/' ? '/index.html' : extname(pathname) ? pathname : pathname + '.html'))

// Every published document and internal destination must exist in the static artifact.
await verifyGuideIndexes(output)
for (const entry of pages) {
  const html = await readFile(fileFor(entry.route), 'utf8')
  const { document } = parseHTML(html)
  assert.equal(document.querySelectorAll('h1').length, 1, `${entry.route}: one page title`)
  await verifyGuideHead(entry, document, output)
  for (const link of document.querySelectorAll('a[href]')) {
    const value = link.getAttribute('href')
    if (!value.startsWith('/') && !value.startsWith('#')) continue
    const url = new URL(value, `http://localhost${entry.route}`)
    const path = fileFor(url.pathname)
    await access(path).catch(() => { throw new Error(`${entry.route}: missing destination ${value}`) })
    if (url.hash && extname(path) === '.html') {
      const destination = parseHTML(await readFile(path, 'utf8')).document
      assert(destination.getElementById(decodeURIComponent(url.hash.slice(1))), `${entry.route}: missing fragment ${value}`)
    }
  }
}

for (const route of legacyAnchors.routes.filter(route => route.destination)) {
  const document = parseHTML(await readFile(fileFor(new URL(route.destination).pathname), 'utf8')).document
  for (const [alias, target] of Object.entries(route.aliases)) {
    const marker = document.getElementById(alias)
    assert(marker, `Missing compatibility fragment ${alias}`)
    assert(document.getElementById(target), `Missing real section ${target}`)
    let next = marker.nextElementSibling
    while (next?.classList.contains('design-legacy-anchor')) next = next.nextElementSibling
    assert.equal(next?.id, target, `${alias} must immediately precede its equivalent section`)
  }
}

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname)
    const file = fileFor(pathname)
    if (!file.startsWith(output + sep)) { response.writeHead(403); response.end(); return }
    response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
    response.end(await readFile(file))
  } catch { response.writeHead(404); response.end('Not found') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const errors = []
const results = []
const versions = []
const visualMatrix = []
const teaching = []
try {
  // The engines share nothing but the read-only server, so they run side by side; each keeps its own findings in order.
  const verify = async ([engine, launcher]) => {
    const browser = await launcher.launch()
    const version = { engine, version: browser.version() }
    const results = [], visualMatrix = [], teaching = []
    const findings = { version, results, visualMatrix, teaching }
    try {
      if (process.env.SITE_TEST_SECTION === 'expansion') { teaching.push(await verifyExpansion(browser, { origin, engine, artifacts })); return findings }
      if (process.env.SITE_TEST_SECTION === 'readiness') { results.push(...await verifyTeachingReadiness(browser, { origin, engine })); return findings }
      if (process.env.SITE_TEST_SECTION === 'teaching') { teaching.push(await verifyTeaching(browser, { origin, engine, artifacts })); return findings }
      visualMatrix.push(...await verifyVisualMatrix(browser, { origin, engine, artifacts }))
      results.push(...await verifyHeaderReadiness(browser, { origin, engine }))
      const specimen = await browser.newPage({ reducedMotion: 'reduce' })
      const specimenModule = /\/_astro\/FoundationPreview\.[^/]+\.js$/
      let releaseSpecimen
      const specimenGate = new Promise(resolve => { releaseSpecimen = resolve })
      await specimen.route(specimenModule, async route => { await specimenGate; await route.continue() })
      const specimenRequest = specimen.waitForRequest(specimenModule)
      const specimenNavigation = specimen.goto(origin + '/foundations/sizing', { waitUntil: 'domcontentloaded' })
      try {
        await specimenRequest
        const name = specimen.getByRole('textbox', { name: 'Project name' })
        await name.waitFor({ state: 'visible' })
        for (const control of await specimen.locator('.design-specimen input, .design-specimen button').all()) {
          assert(await control.isDisabled(), `${engine}: SSR specimen must wait for its local behavior`)
        }
        releaseSpecimen()
        await specimenNavigation
        await specimen.getByRole('radio', { name: 'Compact', exact: true }).check()
        await name.fill('First submission')
        await specimen.getByRole('button', { name: 'Save changes', exact: true }).click()
        await specimen.getByRole('status').filter({ hasText: 'Saved “First submission”' }).waitFor()
        results.push(`${engine}: held specimen module disables inputs; first mounted submission retains the entered value`)
      } finally {
        releaseSpecimen()
        await specimenNavigation.catch(() => {})
        await specimen.close()
      }
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: theme, reducedMotion: 'reduce' })
        page.on('pageerror', error => errors.push(`${engine}/${theme}: ${error.message}`))
        if (engine === 'chromium' && theme === 'light') {
          await page.goto(origin + '/')
          await page.screenshot({ path: resolve(artifacts, 'overview.png') })
        }
        await page.goto(origin + '/foundations/sizing')
        await page.getByRole('radio', { name: 'Compact', exact: true }).check()
        assert.equal(await page.getByRole('radio', { name: 'Comfortable', exact: true }).isChecked(), false)
        const field = page.getByRole('textbox', { name: 'Project name' })
        await field.fill('Accessible field notes')
        await page.getByRole('button', { name: 'Save changes', exact: true }).click()
        await page.getByRole('status').filter({ hasText: 'Saved “Accessible field notes”' }).waitFor()
        await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.timeline === document.timeline && animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))))
        await page.screenshot({ path: resolve(artifacts, `${engine}-${theme}-desktop.png`), fullPage: false })
        await page.goto(origin + '/principles')
        await page.getByRole('button', { name: /Search/i }).first().click()
        const search = page.locator('dialog input').first()
        if (engine === 'chromium') {
          await page.emulateMedia({ forcedColors: 'active' })
          await search.focus()
          const focus = await search.evaluate(element => ({ value: element.value, visible: element.matches(':focus-visible'), style: getComputedStyle(element).outlineStyle, width: parseFloat(getComputedStyle(element).outlineWidth) }))
          assert.equal(focus.value, '')
          assert(focus.visible && focus.style !== 'none' && focus.width >= 2, 'Empty forced-color command input has visible keyboard focus')
          await page.screenshot({ path: resolve(artifacts, `${engine}-${theme}-search-forced-colors.png`) })
          await page.emulateMedia({ forcedColors: 'none' })
          results.push(`${engine}/${theme}: empty forced-color command input has visible focus`)
        }
        await search.fill('recovery')
        await page.locator('dialog a[href="/patterns/recovery"]').first().waitFor()
        const searchMaterial = await page.locator('dialog[open]').evaluate(element => {
          const reference = document.createElement('dialog')
          reference.className = 'dialog command'
          document.body.append(reference)
          const actual = getComputedStyle(element), canonical = getComputedStyle(reference)
          const differences = ['backgroundColor', 'boxShadow', 'borderTopLeftRadius', 'cornerShape'].filter(property => actual[property] !== canonical[property]).map(property => ({ property, actual: actual[property], canonical: canonical[property] }))
          const result = { differences, command: element.classList.contains('command'), input: Boolean(element.querySelector('.command-input')), list: Boolean(element.querySelector('.listbox.command-list')), body: Boolean(element.querySelector('.listbox-option .listbox-body')) }
          reference.remove()
          return result
        })
        assert.deepEqual(searchMaterial.differences, [], `${engine}/${theme}: canonical command frame material`)
        assert(searchMaterial.command && searchMaterial.input && searchMaterial.list && searchMaterial.body, 'Search must use canonical command/listbox parts')
        await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.timeline === document.timeline && animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {}))))
        await page.screenshot({ path: resolve(artifacts, `${engine}-${theme}-search.png`) })
        results.push(`${engine}/${theme}: canonical command frame and listbox parts render correctly`)

        await search.press('Escape')
        await page.setViewportSize({ width: 320, height: 800 })
        await page.goto(origin + '/foundations/typography')
        const menu = page.getByRole('button', { name: 'Menu', exact: true })
        await menu.click()
        await page.getByRole('dialog', { name: 'Navigation', exact: true }).waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('dialog', { name: 'Navigation', exact: true }).waitFor({ state: 'hidden' })
        await page.locator('.design-compact-nav summary').click()
        await page.locator('.design-compact-nav a[href="/patterns/forms"]').click()
        await page.waitForURL('**/patterns/forms')
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${engine}/${theme}: narrow overflow`)
        await page.screenshot({ path: resolve(artifacts, `${engine}-${theme}-mobile.png`), fullPage: false })
        await page.locator('html').evaluate(el => { el.style.fontSize = '200%' })
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${engine}/${theme}: text resize overflow`)
        if (engine === 'chromium') {
          await page.emulateMedia({ forcedColors: 'active' })
          await page.locator('.design-compact-nav summary').focus()
          assert(await page.locator('.design-compact-nav summary').evaluate(element => getComputedStyle(element).outlineStyle !== 'none'), 'Forced-colors keyboard focus remains visible')
        }
        results.push(`${engine}/${theme}: density, submit, first-click search, menu Escape, narrow navigation, reflow and 200% text`)
        await page.close()
      }
      teaching.push(await verifyTeaching(browser, { origin, engine, artifacts }))
      teaching.push(await verifyExpansion(browser, { origin, engine, artifacts }))
      return findings
    } finally { await browser.close() }
  }
  const engines = [['chromium', chromium], ['webkit', webkit]].filter(([engine]) => !process.env.SITE_TEST_ENGINE || process.env.SITE_TEST_ENGINE === engine)
  // Let both engines finish before failing, so one report names every engine's failure.
  const runs = await Promise.allSettled(engines.map(verify))
  const failures = runs.filter(run => run.status === 'rejected').map(run => run.reason)
  if (failures.length) throw failures.length === 1 ? failures[0] : new AggregateError(failures, failures.map(error => error.message).join('\n\n'))
  for (const { value } of runs) {
    versions.push(value.version)
    results.push(...value.results)
    visualMatrix.push(...value.visualMatrix)
    teaching.push(...value.teaching)
  }
  assert.deepEqual(errors, [], 'No browser runtime errors')
  const report = { routes: pages.length, versions, results, visualMatrix, teaching, forcedColors: ['readiness','expansion'].includes(process.env.SITE_TEST_SECTION) || process.env.SITE_TEST_ENGINE === 'webkit' ? 'not run in this selection' : 'Chromium focus checked', screenReader: 'not tested', screenshots: artifacts }
  await writeFile(resolve(artifacts, process.env.SITE_TEST_SECTION ? `${process.env.SITE_TEST_SECTION}-report.json` : 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} finally { await new Promise(resolve => server.close(resolve)) }
