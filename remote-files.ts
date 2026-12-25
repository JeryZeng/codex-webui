import type { IncomingMessage, ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { basename, dirname, extname, resolve } from "node:path";
import { expandFilePath, LOCAL_FILE_MAX_BYTES } from "./file-service.js";
import { IMAGE_TYPES, LOCAL_IMAGE_MAX_BYTES } from "./image-service.js";
import { parseReviewPaths, validateReviewDiffPaths, validateReviewDiffShape } from "./review-service.js";
import { quote, remoteCommand, sshArgs } from "./remote-config";
import type { NativeTarget } from "./remote-gateway";

const MB=1024*1024;
export function byteRange(header:string|undefined,size:number) {
  if (!header) return {start:0,length:size};
  const match=/^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start=match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
  const end=match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
  return start<=end ? {start,length:end-start+1} : null;
}

export class NativeFiles {
  constructor(private remote:NativeTarget,private rpc:(method:string,params:any)=>Promise<any>) {}
  path(input?:string|null,base=this.remote.cwd) {
    const value=input || base;
    if(typeof value!=="string" || value.includes("\0") || value.length>8192)throw Error("Invalid path");
    if(value==="~")return this.remote.home;
    return value.startsWith("~/") ? resolve(this.remote.home,value.slice(2)) : resolve(base,value);
  }
  private ssh(script:string) {
    const {server,env}=this.remote.target;
    return spawn("ssh",sshArgs(server,remoteCommand(env,script)));
  }
  private run(script:string,input?:Buffer|string) {
    return new Promise<string>((ok,fail)=>{
      const proc=this.ssh(script),chunks:Buffer[]=[];
      const timeout=setTimeout(()=>proc.kill(),30000);
      let size=0;
      proc.stdout.on("data",chunk=>{
        if((size+=chunk.length)>4*MB)proc.kill();
        else chunks.push(chunk);
      });
      proc.stderr.resume();
      proc.stdin.on("error",()=>{});
      proc.on("error",fail);
      proc.on("close",code=>{
        clearTimeout(timeout);
        if(code===0 && size<=4*MB)ok(Buffer.concat(chunks).toString());
        else fail(Error("Remote command failed"));
      });
      proc.stdin.end(input);
    });
  }
  private async metadata(path:string){
    const meta=await this.rpc("fs/getMetadata",{path});
    if(meta.isSymlink)throw Error("Symbolic link");
    return meta;
  }
  private async download(req:IncomingMessage,res:ServerResponse,url:URL){
    const query=url.searchParams;
    const image=url.pathname==="/api/images/local";
    const preview=url.pathname==="/api/files/preview-asset";
    const raw=query.get("path");
    if(!raw)throw Error("Missing path");
    let path=this.path(image && !/^file:/i.test(raw) ? raw : expandFilePath(raw,this.remote.home),this.path(query.get("cwd")));
    let meta=await this.metadata(path);
    if(!meta.isFile)throw Error("Unavailable");
    if(preview){
      const asset=query.get("asset");
      if(!/\.html?$/i.test(path) || !asset || asset.length>4096 || /[\\\0]/.test(asset) ||
        !/\.(?:html?|css|[cm]?js|json|wasm|png|jpe?g|gif|webp|svg|ico|avif|woff2?|ttf|otf|mp[34]|webm|ogg|wav)$/i.test(asset))
        throw Error("Invalid preview");
      path=dirname(path);
      for(const part of asset.split("/")){
        if(!part || part.startsWith(".")) throw Error("Invalid asset component");
        path=resolve(path,part);
        meta=await this.metadata(path);
      }
    }
    const size=meta.sizeBytes;
    if(!meta.isFile || !Number.isSafeInteger(size) || size<0 ||
       size>(image?LOCAL_IMAGE_MAX_BYTES:preview?32*MB:LOCAL_FILE_MAX_BYTES))throw Error("Unavailable");
    const type=image ? IMAGE_TYPES.get(extname(path).toLowerCase()) : "application/octet-stream";
    if(!type)throw Error("Unsupported image");
    const range=byteRange(req.headers.range,size);
    if(!range){res.writeHead(416,{"content-range":"bytes */"+size});res.end();return}
    const {start,length}=range;
    const name=encodeURIComponent(basename(path)).replace(/['()*]/g,ch=>"%"+ch.charCodeAt(0).toString(16));
    const headers={
      "content-type":type,"content-length":String(length),"accept-ranges":"bytes",
      "content-disposition":(image?"inline":"attachment")+"; filename*=UTF-8''"+name,
      "cross-origin-resource-policy":"same-origin",
      ...(req.headers.range?{"content-range":"bytes "+start+"-"+(start+length-1)+"/"+size}:{})
    };
    if(!req.headers.range && size<=2*MB){
      const {dataBase64}=await this.rpc("fs/readFile",{path});
      const data=Buffer.from(dataBase64,"base64");
      if(data.length!==size)throw Error("File changed");
      res.writeHead(200,headers);
      res.end(data);
      return;
    }
    // Absolute path, quoted as one shell argument. Stream the requested
    // bytes with backpressure instead of materializing a large base64 RPC.
    if(res.destroyed)return;
    const child=this.ssh("tail -c +"+(start+1)+" "+quote(path)+" | head -c "+length);
    child.stdin.end();
    child.stderr.resume();
    res.on("close",()=>child.kill());
    child.on("error",()=>res.destroy());
    res.writeHead(req.headers.range?206:200,headers);
    child.stdout.pipe(res);
  }
  async http(req:IncomingMessage,res:ServerResponse,url:URL){
    res.setHeader("cache-control","no-store");
    res.setHeader("x-content-type-options","nosniff");
    const query=url.searchParams,route=url.pathname;
    const json=(data:any,status=200)=>{
      res.writeHead(status,{"content-type":"application/json; charset=utf-8"});
      res.end(JSON.stringify(data));
    };
    const file=["/api/files/download","/api/images/local","/api/files/preview-asset"].includes(route);
    try {
      if(req.method==="POST"){
        const upload=route==="/api/files/upload";
        if(!upload && route!=="/api/folders")return json({error:"Method not allowed"},405);
        if(req.headers["content-type"]?.split(";")[0] !== (upload?"application/octet-stream":"application/json"))
          return json({error:"Unsupported type"},415);
        const chunks:Buffer[]=[];
        let size=0;
        for await(const chunk of req.iterator({destroyOnReturn:false})){
          if((size+=chunk.length)>(upload?25*MB:8192)){req.resume();return json({error:"Too large"},413)}
          chunks.push(chunk);
        }
        const body=Buffer.concat(chunks);
        const input=upload?null:JSON.parse(body.toString());
        const name=upload?basename(query.get("name")||""):input?.name;
        if(typeof name!=="string" || !name.trim() || name==="." || name===".." ||
           /[\\/\x00-\x1f\x7f]/.test(name) || Buffer.byteLength(name)>255)throw Error("Invalid name");
        if(upload){
          const dir=(await this.run("umask 077; mktemp -d /tmp/codex-upload.XXXXXXXX")).trim();
          if(!/^\/tmp\/codex-upload\.[a-zA-Z0-9]+$/.test(dir))throw Error("Invalid upload directory");
          const path=resolve(dir,name);
          await this.run("umask 077; set -C; cat > "+quote(path),body);
          return json({path},201);
        }
        if(!input?.path)throw Error("Missing path");
        const path=resolve(this.path(input.path),name);
        await this.run("mkdir "+quote(path));
        return json({name,path},201);
      }
      if(file)return await this.download(req,res,url);
      if(route==="/api/folders"){
        const root=query.get("workspaceRoot");
        const path=this.path(query.get("path")||root||"~");
        const top=root?this.path(root):"/";
        if(top!=="/" && path!==top && !path.startsWith(top+"/"))throw Error("Outside workspace");
        const {entries}=await this.rpc("fs/readDirectory",{path});
        const rows=(field:string)=>entries.filter((entry:any)=>entry[field] && !entry.fileName.startsWith("."))
          .map((entry:any)=>({name:entry.fileName,path:resolve(path,entry.fileName)}))
          .sort((a:any,b:any)=>a.name.localeCompare(b.name));
        return json({path,parent:path===top?null:dirname(path),folders:rows("isDirectory"),...(root?{files:rows("isFile")}:{})});
      }
      const cwd=this.path(query.get("cwd"));
      if(route==="/api/workspace/context"){
        const branch=await this.run("git -C "+quote(cwd)+" branch --show-current").catch(()=>"");
        return json({cwd,environment:"SSH",project:basename(cwd)||cwd,branch:branch.trim()||"No branch"});
      }
      if(route==="/api/files/search"){
        const queryText=query.get("query")||"";
        const listing=queryText.trim()?await this.run("cd "+quote(cwd)+
          " && find . \\( -name .git -o -name node_modules \\) -prune -o "+
          "\\( -type d -exec printf 'd%s\\0' {} + \\) -o \\( -type f -exec printf 'f%s\\0' {} + \\) | head -c 2097152"):"";
        const items=listing.split("\0").slice(0,-1).filter(x=>x.startsWith("./",1) &&
            x.slice(3).toLowerCase().includes(queryText.toLowerCase()))
          .map(x=>({path:x.slice(3),kind:x[0]==="d"?"folder":"file"}))
          .sort((a,b)=>a.path.length-b.path.length).slice(0,30);
        return json({cwd,query:queryText,items});
      }
      return json({error:"Not found"},404);
    }catch{
      if(res.headersSent)res.destroy();
      else json({error:file?"File unavailable":"Remote operation failed"},file?404:400);
    }
  }
  async tokenUsage(path:string){
    // Never send the full rollout (which can contain large images) over SSH.
    const line=await this.run("tail -c 1048576 "+quote(path)+" | grep '\"token_count\"' | tail -n 1");
    const event=JSON.parse(line);
    if(event.type!=="event_msg" || event.payload?.type!=="token_count")return;
    const info=event.payload.info,modelContextWindow=info?.model_context_window;
    const totalTokens=info?.last_token_usage?.total_tokens;
    if(Number.isFinite(modelContextWindow) && modelContextWindow>0 && Number.isFinite(totalTokens) && totalTokens>=0)
      return {modelContextWindow,last:{totalTokens}};
  }
  async review(cwd:string,diff:string,action:string){
    if(!["undo","reapply"].includes(action))throw Error("Invalid action");
    validateReviewDiffShape(diff);
    const root=this.path(cwd);
    const cd="cd "+quote(root)+" && test \"$(git rev-parse --show-toplevel)\" = \"$(pwd -P)\" && ";
    const paths=parseReviewPaths(await this.run(cd+"git apply --numstat -z",diff));
    validateReviewDiffPaths(root,paths,false);
    // Reject links in every component, including a deleted target's parents.
    const components=new Set<string>();
    for(const path of paths){
      let part=root;
      for(const segment of path.split("/"))components.add(part=resolve(part,segment));
    }
    const checks=[...components].map(path=>"test ! -L "+quote(path)).join(" && ");
    if(Buffer.byteLength(checks)>64000)throw Error("Patch has too many paths");
    await this.run(checks);
    const apply="git apply --whitespace=nowarn"+(action==="undo"?" --reverse":"");
    await this.run(cd+apply+" --check",diff);
    await this.run(cd+apply,diff);
    return {ok:true,root,action};
  }
  terminal=({cwd,cols,rows,onData,onExit}:any)=>{
    const child=this.ssh('cd '+quote(this.path(cwd))+' || exit 1; export TERM=xterm-256color COLUMNS='+Number(cols)+' LINES='+Number(rows)+
      '; if command -v script >/dev/null; then exec script -qec "\${SHELL:-/bin/sh} -i" /dev/null; fi; exec "\${SHELL:-/bin/sh}" -i');
    child.stdout.setEncoding("utf8").on("data",onData);
    child.stderr.setEncoding("utf8").on("data",onData);
    child.stdin.on("error",()=>{});
    child.on("error",err=>onData(err.message));
    child.on("close",exitCode=>onExit({exitCode}));
    return {pid:child.pid,write:(data:string)=>child.stdin.write(data),resize:()=>false,kill:()=>child.kill()};
  };
}
