import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectAccess } from '../server/network.ts'
const network = {
  BackendState: 'Running',
  Self: { DNSName: 'study.example.ts.net.' },
  Peer: {
    mobile: { Online: true, OS: 'android', HostName: 'not-to-be-displayed' },
    old: { Online: false, OS: 'iOS' },
  },
}
const site = 'study.example.ts.net:8443'
const access = {
  TCP: { 8443: { HTTPS: true } },
  Web: { [site]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:4178' } } } },
}
test('HTTPS setup checks login, private DNS and certificate availability before enabling Serve', () => {
  assert.equal(inspectAccess({ BackendState: 'NeedsLogin' }, {}, 4178).canEnable, undefined)
  const locked = inspectAccess(network, {}, 4178)
  assert(locked.needsDNS)
  assert.equal(locked.url, '')
  assert.equal(locked.onlinePhones, 1)
  assert(!JSON.stringify(locked).includes('not-to-be-displayed'))
  assert(!locked.canEnable)
  const ready = inspectAccess({ ...network, CertDomains: ['study.example.ts.net'] }, {}, 4178)
  assert(ready.canEnable)
  assert(!ready.url)
})
test('only an HTTPS route for the intended local port is accepted, and a public or occupied port is left alone', () => {
  assert.equal(inspectAccess(network, access, 4178).url, 'https://' + site)
  for (const r of [
    inspectAccess(network, { ...access, AllowFunnel: { [site]: true } }, 4178),
    inspectAccess(network, access, 7000),
    inspectAccess(network, { ...access, TCP: { 8443: { HTTPS: false } } }, 4178),
  ]) {
    assert.equal(r.url, '')
    assert(!r.canEnable)
  }
})
