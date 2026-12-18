// Local gate for the native core and private, manually requested iPad build.
// This check never logs into Tailscale or dispatches a cloud build.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import path from 'node:path'
const sdk=path.resolve('.runtime/app-sdk')
const read=name=>readFileSync(name,'utf8')
const win=process.platform==='win32'
const go=path.join(sdk,'go','bin',win?'go.exe':'go')
const bash=win?path.join(process.env.ProgramFiles,'Git','bin','bash.exe'):'bash'
const actionlint=path.join(sdk,'tools',win?'actionlint.exe':'actionlint')
const check=(command,args,cwd=process.cwd(),env=process.env)=>{
 const proc=spawnSync(command,args,{stdio:'inherit',windowsHide:true,cwd,env})
 if(proc.error)throw proc.error
 assert.equal(proc.status,0,command+' check failed')
}
const env=existsSync(go)?{...process.env,...{GOROOT:path.join(sdk,'go'),GOPATH:path.join(sdk,'gopath'),GOENV:'off',GOTOOLCHAIN:'local',GOCACHE:path.join(sdk,'gocache'),GOMAXPROCS:'5'}}:process.env
const binary=existsSync(go)?go:'go'
check(binary,['mod','verify'],'clients/netcore',env)
check(binary,['test','-tags','cmltest,'+read('clients/netcore/tags.txt').trim(),'-mod=readonly','-count=1','.'],'clients/netcore',env)
check(bash,['-n','clients/apple/Build.sh'])
if(existsSync(actionlint))check(actionlint,['.github/workflows/ipad-device.yml'])
const workflow=read('.github/workflows/ipad-device.yml')
assert(workflow.includes('workflow_dispatch:')&&!/\n\s*(?:pull_request|push|schedule):/.test(workflow))
assert(workflow.includes('github.event.repository.private')&&workflow.includes('timeout-minutes: 20'))
assert(!/secrets\.|id-token: write|write-all|upload-release/.test(workflow))
assert.equal([...workflow.matchAll(/uses: actions\/[\w-]+@[0-9a-f]{40}/g)].length,3)
const plist=read('clients/apple/Info.plist')
for(const k of ['NSCameraUsageDescription','NSPhotoLibraryUsageDescription','NSLocalNetworkUsageDescription','CFBundleExecutable']) assert(plist.includes('<key>'+k+'</key>'))
const web=read('clients/apple/CML.swiftpm/BrowserController.swift')
assert(web.includes('tunnel.allowFailover = false')&&web.includes('proxyConfigurations = [tunnel]')&&web.includes('host.owns(url)'))
assert(!web.includes('useCredential'))
const net=read('clients/apple/CML.swiftpm/PrivateNetwork.swift')
assert(net.includes('login.tailscale.com')&&net.includes('isExcludedFromBackup = true'))
const build=read('clients/apple/Build.sh')
assert(build.includes('iphoneos')&&build.includes('arm64-apple-ios')&&build.includes('CML_EMBEDDED'))
check(process.execPath,['clients/apple/Package.mjs','--check-only'])
console.log('PASS: tunnel tests, dependency checks, restricted build policy and source package; device validation is separate.')
