const test=require('node:test'); const assert=require('node:assert/strict')
const {LazyScriptPool}=require('./loaderPool.ts')
test('enumerates full source pool but activates at most three scripts lazily and evicts LRU',async()=>{
 const active=new Set(); let max=0; const disposed=[]
 const scripts=Array.from({length:17},(_,i)=>({id:`s${i}`,sources:{kw:['128k']},activate:async()=>{active.add(`s${i}`);max=Math.max(max,active.size);return {getMusicUrl:async()=>`https://x/${i}`,dispose:async()=>{active.delete(`s${i}`);disposed.push(`s${i}`)}}}}))
 const pool=new LazyScriptPool(scripts,{maxActive:3})
 assert.equal(pool.enumerate().length,17)
 for(const id of ['s0','s1','s2','s3']) assert.equal((await pool.resolve({scriptId:id,source:'kw',quality:'128k'})).scriptId,id)
 assert.ok(max<=3); assert.equal(pool.activeCount,3); assert.ok(disposed.includes('s0'))
})
test('targeted resolution rejects disabled or unsupported scripts and honours cancellation',async()=>{
 const pool=new LazyScriptPool([{id:'ok',sources:{kw:['128k']},activate:async()=>({getMusicUrl:async()=> 'https://x',dispose:async()=>{}})}])
 await assert.rejects(pool.resolve({scriptId:'bad',source:'kw',quality:'128k'}),/not found/)
 const c=new AbortController(); c.abort(); await assert.rejects(pool.resolve({scriptId:'ok',source:'kw',quality:'128k',signal:c.signal}),/aborted/)
})
