import assert from 'node:assert/strict'
import test from 'node:test'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { createApp } from '../server/app.ts'
import { base, hash } from '../server/core.ts'
import { androidPackage, ipadPackage, appLinks, clientVersion, platformVersion } from '../server/clients.ts'

test('install links are per-host and never include credentials, API paths, or a pairing value', () => {
  const safe = 'https://desk-one.example.ts.net:8443'
  const links = appLinks(safe)!
  assert.equal(links.root, safe + '/')
  assert.equal(links.landing, safe + '/install')
  assert.equal(new URL(links.connect).searchParams.get('server'), safe)
  assert.deepEqual([...new URL(links.connect).searchParams.keys()], ['server'])
  assert.equal(appLinks('https://desk.example.ts.net:99999'), null)
  assert.equal(appLinks('https://desk.example.ts.net:82'), null)
  assert.equal(appLinks('https://desk.example.ts.net:443')?.root, 'https://desk.example.ts.net:443/')
  const invalidUser = new URL(safe)
  invalidUser.username = 'invalid'
  for (const value of [
    'http://desk.example.ts.net',
    'https://foo.example.org',
    'https://a.b.ts.net.invalid',
    invalidUser.href,
    'https://a.b.ts.net/path',
    'https://a.b.ts.net?code=1',
    'https://a.b.ts.net#test',
    '<a>',
    'file://invalid',
  ])
    assert.equal(appLinks(value), null)
})
test('release metadata, manifest version, public files and native application policies agree', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'))
  assert.equal(pkg.nativeClientVersion, clientVersion)
  assert.equal(pkg.version, platformVersion)
  const native = fs.readFileSync(path.join(base, 'clients/android/AndroidManifest.xml'), 'utf8')
  assert(native.includes('android:versionName="' + clientVersion + '"'))
  assert(
    native.includes('android:usesCleartextTraffic="false"') && native.includes('android:allowBackup="false"'),
  )
  assert(!native.includes('android:debuggable="true"'))
  assert.equal(native.match(/<uses-permission /g)?.length, 2)
  assert(
    native.includes('android.permission.ACCESS_NETWORK_STATE') &&
      native.includes('android.permission.INTERNET') &&
      !native.includes('BIND_VPN_SERVICE'),
  )
  const android = fs.readFileSync(path.join(base, 'clients/android/src/ClassroomActivity.java'), 'utf8')
  assert(
    android.includes('setWebContentsDebuggingEnabled(false)') &&
      android.includes('setAllowFileAccess(false)'),
  )
  assert(!android.includes('addJavascriptInterface') && !android.includes('.proceed()'))
  const manifest = JSON.parse(fs.readFileSync(path.join(base, 'public/manifest.webmanifest'), 'utf8'))
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert(fs.statSync(path.join(base, 'public/apple-touch-icon.png')).size > 500)
  const b = fs.readFileSync(path.join(base, 'public/apple-touch-icon.png'))
  assert.equal(b.readUInt32BE(16), 180)
  assert.equal(b.readUInt32BE(20), 180)
  const pkgRoot = path.join(base, 'clients/apple/CML.swiftpm')
  const project = fs.readFileSync(path.join(pkgRoot, 'Package.swift'), 'utf8')
  const swift = fs.readFileSync(path.join(pkgRoot, 'BrowserController.swift'), 'utf8')
  assert(
    project.includes('.iOSApplication(') &&
      project.includes('displayVersion: "' + clientVersion + '"') &&
      !project.includes('teamIdentifier:'),
  )
  assert(
    swift.includes('host.owns(url)') &&
      swift.includes('web.isInspectable = false') &&
      !swift.includes('useCredential'),
  )
  const icon = fs.readFileSync(path.join(pkgRoot, 'Assets.xcassets/AppIcon.appiconset/Icon.png'))
  assert.equal(icon.readUInt32BE(16), 1024)
  assert.equal(icon.readUInt32BE(20), 1024)
  assert.equal(icon[25], 2)
})
test('unpaired private install page exposes the selected release only; owner and device boundaries remain intact', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-clients-'))
  const local = path.join(folder, 'local'),
    dir = path.join(local, 'test-clients', 'android')
  const release = path.join(dir, 'CML-Android.apk')
  fs.mkdirSync(dir, { recursive: true })
  const bytes = Buffer.alloc(9620, 1)
  bytes.writeUInt32LE(0x04034b50, 0)
  const info = {
    version: clientVersion,
    code: 30000,
    size: bytes.length,
    sha256: hash(bytes),
    certificate: 'b'.repeat(64),
    ignore: 'untrusted-field',
  }
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify(info))
  fs.writeFileSync(release, bytes)
  const apple = path.join(local, 'test-clients', 'apple')
  fs.mkdirSync(apple, { recursive: true })
  const ipa = Buffer.from(bytes)
  ipa.write('Payload/CML.app/Info.plist', 90)
  ipa.write('Payload/CML.app/CML', 200)
  fs.writeFileSync(path.join(apple, 'CML-iPad.ipa'), ipa)
  assert.equal(ipadPackage(apple), null)
  fs.writeFileSync(path.join(apple, 'CML-iPad.ipa.sha256'), hash(bytes))
  assert.equal(ipadPackage(apple), null)
  fs.writeFileSync(path.join(apple, 'CML-iPad.ipa.sha256'), hash(ipa) + '  CML-iPad.ipa')
  assert.equal(ipadPackage(apple)?.info.sha256, hash(ipa))
  assert.equal(androidPackage(dir)?.info.size, bytes.length)
  assert(!JSON.stringify(androidPackage(dir)?.info).includes('untrusted-field'))
  const tailURL = 'https://desk-one.example.ts.net:8443',
    headers = { host: new URL(tailURL).host, 'x-forwarded-proto': 'https' }
  const { app, d } = await createApp({
    home: path.join(folder, 'home'),
    tailURL,
    port: 0,
    local,
    workers: false,
    test: true,
  })
  await app.ready()
  t.after(async () => {
    await app.close()
    if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('cml-clients-'))
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  const course = d.edit({ revision: d.rev(), op: 'course.create', title: '只有配对后才能显示' }).id!
  const get = (url: string, extra: Record<string, string> = {}) =>
    app.inject({ url, headers: { ...headers, ...extra } })
  const res = await get('/install')
  assert.equal(res.statusCode, 200)
  assert(
    res.body.includes('用安卓版打开') &&
      res.body.includes('添加到主屏幕') &&
      res.body.includes(encodeURIComponent(tailURL)),
  )
  assert(
    !res.body.includes('只有配对后才能显示') &&
      !res.body.includes('untrusted-field') &&
      !res.body.includes('cml_sid') &&
      !res.body.includes('<script'),
  )
  assert(!res.headers['set-cookie'])
  const tablet = await get('/install', { 'user-agent': 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)' })
  assert(tablet.body.indexOf('<h2>iPad') < tablet.body.indexOf('<h2>Android'))
  assert(tablet.body.includes('下载 iPad IPA') && tablet.body.includes('AltStore Classic'))
  const ios = await get('/install/CML-iPad.ipa')
  assert.equal(ios.statusCode, 200)
  assert.equal(ios.headers['x-cml-sha256'], hash(ipa))
  assert.equal(ios.headers['content-type'], 'application/octet-stream')
  assert.match(String(ios.headers['cache-control']), /no-store/)
  assert.deepEqual(ios.rawPayload, ipa)
  assert.equal((await get('/install/CML-iPad.ipa', { host: 'untrusted.example.org' })).statusCode, 403)
  const apk = await get('/install/CML-Android.apk')
  assert.equal(apk.statusCode, 200)
  assert.deepEqual(apk.rawPayload, bytes)
  assert.equal(apk.headers['x-cml-sha256'], info.sha256)
  assert.match(String(apk.headers['content-type']), /application\/vnd.android.package-archive/)
  assert.match(String(apk.headers['cache-control']), /no-store/)
  assert.equal((await get('/install/CML-Android.apk', { host: 'untrusted.example.org' })).statusCode, 403)
  assert.equal((await get('/install', { host: 'untrusted.example.org' })).statusCode, 403)
  assert.equal((await get('/api/state')).statusCode, 401)
  assert.equal((await get('/api/settings')).statusCode, 401)
  assert.equal((await get('/install/release.json')).statusCode, 404)
  const session = await app.inject({
    url: '/api/session',
    method: 'POST',
    headers: { 'x-cml': '1' },
    payload: {},
  })
  const owner = { cookie: String(session.headers['set-cookie']).split(';')[0], 'x-cml': '1' }
  const settings = (await app.inject({ url: '/api/settings', headers: owner })).json()
  assert(settings.installQR.startsWith('data:image/png;base64,'))
  assert.equal(settings.android.sha256, info.sha256)
  assert.equal(settings.ipad.sha256, hash(ipa))
  assert(!JSON.stringify(settings.android).includes('untrusted-field'))
  const code = (
    await app.inject({ url: '/api/settings/pair', method: 'POST', headers: owner, payload: {} })
  ).json().code
  assert(code.length === 8 && !res.body.includes(code))
  const submit = () =>
    app.inject({
      url: '/api/session',
      method: 'POST',
      headers: { ...headers, 'x-cml': '1', origin: tailURL, 'user-agent': 'CMLAndroid/' + clientVersion },
      payload: { code, bootstrap: true },
    })
  const mobile = await submit()
  assert.equal(mobile.statusCode, 200)
  const cookie = String(mobile.headers['set-cookie']).split(';')[0]
  assert(mobile.json().state.courses.some((c: { id: string }) => c.id === course))
  assert.equal(mobile.json().state.local, false)
  assert.equal((await get('/api/settings', { cookie })).statusCode, 403)
  assert.equal((await submit()).statusCode, 401)
  assert.equal((await get('/api/state', { cookie })).statusCode, 200)
  const exportURL = '/api/flow/' + course + '?branch=' + d.course(course).branch + '&download=1'
  assert.match(
    String((await get(exportURL, { cookie })).headers['content-disposition']),
    /attachment; filename="CML-flow.json"/,
  )
  const grants = (await app.inject({ url: '/api/settings', headers: owner })).json().grants
  const paired = grants.find((g: { label: string }) => g.label.startsWith('Android 应用'))
  assert(paired)
  await app.inject({
    url: '/api/settings/revoke',
    method: 'POST',
    headers: owner,
    payload: { id: paired.id, confirm: true },
  })
  assert.equal((await get('/api/state', { cookie })).statusCode, 401)
  bytes[12] = 2
  fs.writeFileSync(release, bytes)
  assert.equal(androidPackage(dir), null)
  assert.equal(
    hash((await get('/install/CML-Android.apk')).rawPayload),
    info.sha256,
    'active release is immutable even if the disk copy changes',
  )
})
test('missing APK hides the download, no default fixture can ever serve the real installer', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-no-package-'))
  const { app } = await createApp({
    home: folder,
    port: 0,
    test: true,
    workers: false,
    local: path.join(folder, 'local'),
  })
  t.after(async () => {
    await app.close()
    if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('cml-no-package-'))
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  assert.equal((await app.inject({ url: '/install/CML-Android.apk' })).statusCode, 404)
  assert(!(await app.inject({ url: '/install' })).body.includes('cmlstudy://'))
})
