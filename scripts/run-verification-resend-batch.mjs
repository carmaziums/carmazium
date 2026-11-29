import fs from 'node:fs';import path from 'node:path';import {gzipSync} from 'node:zlib';import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const plan=JSON.parse(fs.readFileSync(path.join(root,'scripts/verification-resend-plan.json'),'utf8'));
plan.apply=process.env.APPLY_VERIFICATION_BATCH==='true';
const files={'run.cjs':fs.readFileSync(path.join(root,'scripts/verification-resend-batch.cjs'),'utf8'),'plan.json':JSON.stringify(plan)};
const payload=gzipSync(Buffer.from(JSON.stringify(files))).toString('base64');
const remote=`const fs=require('fs'),p=require('path');const d=fs.mkdtempSync('/tmp/carmazium-resend-');const files=JSON.parse(require('zlib').gunzipSync(Buffer.from('${payload}','base64')));for(const [n,c] of Object.entries(files))fs.writeFileSync(p.join(d,n),c);require('child_process').spawnSync(process.execPath,[p.join(d,'run.cjs')],{stdio:'inherit'});`;
const command='node -e '+"'"+remote.replaceAll("'","'\\''")+"'";
const result=spawnSync('flyctl',['ssh','console','--app','carmazium-hjoh9w','--command',command],{encoding:'utf8',timeout:900000,maxBuffer:2*1024*1024});
const lines=((result.stdout||'')+'\n'+(result.stderr||'')).split('\n').filter(x=>x.startsWith('VERIFY_BATCH '));
fs.writeFileSync('/tmp/verification-resend-results.jsonl',lines.join('\n')+'\n');
for(const line of lines) console.log(line);
const summary=lines.map(l=>JSON.parse(l.slice(13))).find(r=>r.summary)?.summary;
if(!summary||summary.failed||result.status!==0){console.error('Batch did not complete; inspect redacted results before any retry');process.exitCode=1;}
