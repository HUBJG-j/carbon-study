import { createHash } from 'node:crypto'

// This constant contains neither private data nor dynamic JavaScript.
// Begin the authenticated snapshot in parallel with downloading the JS/CSS bundles.
export const earlyRequest =
  "window.__cmlOpening=fetch('/api/session',{method:'POST',headers:{'content-type':'application/json','x-cml':'1'},body:'{\"bootstrap\":true}',cache:'no-store',signal:AbortSignal.timeout(12000)}).then(r=>r.ok?r.json():null).catch(()=>null);"
export const earlyDigest = createHash('sha256').update(earlyRequest).digest('base64')
