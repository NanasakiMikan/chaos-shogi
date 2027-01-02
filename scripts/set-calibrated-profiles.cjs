'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path'),vm=require('node:vm');
const args=process.argv.slice(2);assert.equal(args.length,19,'9 lower levels, 10 upper levels (ascending)');
const nums=args.map(Number);assert(nums.every(n=>Number.isSafeInteger(n)&&n>0));assert(nums.every((n,i)=>!i||n>nums[i-1]));
const f=path.resolve(__dirname,'../docs/profiles.js'),ctx=vm.createContext({});vm.runInContext(fs.readFileSync(f,'utf8'),ctx);
const old=ctx.ChaosProfiles,low=['lo900','lo800','lo700','lo600','lo500','lo400','lo300','lo200','lo100'],high=['hi100','hi200','hi300','hi400','hi500','hi600','compact','hi800','hi900','hi1000'];
const p={gentle:old.gentle,lo1100:old.lo1100,lo1000:old.lo1000};
function fixed(n){return{kind:'S',variant:'r9-long',timeMs:15000,softMs:15000,nodeLimit:n};}
low.forEach((k,i)=>p[k]=fixed(nums[i]));assert.deepEqual(JSON.parse(JSON.stringify(old.strong)),{kind:'M',timeMs:1500});p.strong=old.strong;
high.forEach((k,i)=>p[k]=fixed(nums[9+i]));
p.expert={kind:'S',variant:'r9-long',timeMs:1000,softMs:1000,nodeLimit:20000000,fixedTime:true};
fs.writeFileSync(f,'globalThis.ChaosProfiles='+JSON.stringify(p)+';\n');
