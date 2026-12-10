export interface LoaderScriptDescriptor { id:string; sources: Record<string,string[]>; activate:()=>Promise<{getMusicUrl:(info:unknown,type:string)=>Promise<string>;dispose:()=>Promise<void>}> }
export class LazyScriptPool {
 private active = new Map<string, Awaited<ReturnType<LoaderScriptDescriptor['activate']>>>()
 private used = new Map<string,number>(); private tick=0
 constructor(private readonly descriptors:LoaderScriptDescriptor[],private readonly options:{maxActive?:number}={}){}
 get activeCount(){return this.active.size}
 enumerate(){return this.descriptors.map(({id,sources})=>({id,sources}))}
 private descriptor(id:string){const d=this.descriptors.find(x=>x.id===id); if(!d) throw new Error(`script not found: ${id}`); return d}
 private async ensure(d:LoaderScriptDescriptor){const hit=this.active.get(d.id);if(hit){this.used.set(d.id,++this.tick);return hit}
  const max=this.options.maxActive??3
  if(this.active.size>=max){const victim=[...this.active.keys()].sort((a,b)=>this.used.get(a)!-this.used.get(b)!)[0]; await this.active.get(victim)!.dispose();this.active.delete(victim);this.used.delete(victim)}
  const instance=await d.activate();this.active.set(d.id,instance);this.used.set(d.id,++this.tick);return instance}
 async resolve(params:{scriptId:string;source:string;quality:string;musicInfo?:unknown;signal?:AbortSignal}){if(params.signal?.aborted) throw new Error('aborted');const d=this.descriptor(params.scriptId);if(!d.sources[params.source]?.includes(params.quality))throw new Error(`script ${params.scriptId} unsupported quality`);const instance=await this.ensure(d);if(params.signal?.aborted)throw new Error('aborted');const url=await instance.getMusicUrl(params.musicInfo,params.quality);return {url,rawUrl:url,scriptId:d.id}}
 async dispose(){await Promise.all([...this.active.values()].map(x=>x.dispose()));this.active.clear();this.used.clear()}
}
