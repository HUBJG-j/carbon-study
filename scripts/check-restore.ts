import path from 'node:path'
import { verifyRestore } from '../server/backup.ts'
if (!process.argv[2] || !path.isAbsolute(process.argv[2]))
  throw Error('Provide the absolute path to the independently restored directory.')
console.log('CML restore verified:', await verifyRestore(process.argv[2]))
