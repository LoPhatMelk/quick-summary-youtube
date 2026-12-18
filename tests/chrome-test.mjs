import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
import {mkdir} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
export async function launch() {
  const runtime = resolve(homedir(), '.local/share/quick-summary-youtube');
  const profile = resolve(runtime, 'profiles', process.env.QUICK_SUMMARY_TEST_PROFILE || 'verification');
  await mkdir(profile, {recursive:true,mode:0o700});
  const executable = process.env.QUICK_SUMMARY_CHROME || resolve('scripts/linux-chrome');
  const chrome = spawn(executable,
    ['--headless','--remote-debugging-pipe','--enable-unsafe-extension-debugging','--no-first-run',
    '--disable-default-apps','--no-default-browser-check','--mute-audio','--autoplay-policy=user-gesture-required',
    '--user-data-dir='+profile,'about:blank'],
    {stdio:['ignore','ignore','pipe','pipe','pipe'], windowsHide:true});
  chrome.on('error', error => { console.error(error.message); });
  chrome.stdio[2].resume();
  const cbs=new Map(); const listeners=[]; let sequence=0, buffer='';
  const disconnect=error=>{
    for(const cb of cbs.values())cb.reject(error);
    cbs.clear();
  };
  chrome.on('error',disconnect);
  chrome.on('exit',(code,signal)=>disconnect(new Error(`Chrome exited (${signal ?? code})`)));
  chrome.stdio[3].on('error',disconnect);
  chrome.stdio[4].on('error',disconnect);
  chrome.stdio[4].on('data',data=>{buffer+=data; const messages=buffer.split('\0'); buffer=messages.pop(); for(const msg of messages){if(!msg)continue; const event=JSON.parse(msg); if(event.method)for(const fn of listeners)fn(event); const {id,result,error}=event; const cb=cbs.get(id);if(cb){cbs.delete(id);error?cb.reject(new Error(error.message)):cb.resolve(result)}}});
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++sequence; cbs.set(id,{resolve,reject});
    chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    const timeout=Number(process.env.QUICK_SUMMARY_CDP_TIMEOUT_MS) || 30000;
    setTimeout(()=>{if(cbs.delete(id))reject(new Error(method+' timed out'))},timeout).unref()
  });
  return {
    send,
    on:fn=>listeners.push(fn),
    close:async()=>{
      const running=()=>chrome.exitCode===null && chrome.signalCode===null;
      if(running()){
        const closed=new Promise(resolve=>chrome.once('exit',resolve));
        // Chrome can close the debugging pipe before acknowledging Browser.close.
        // Wait for process exit instead of the normal CDP request timeout.
        void send('Browser.close').catch(()=>{});
        await Promise.race([closed,pause(6000,undefined,{ref:false})]);
        if(running()){
          chrome.kill();
          await Promise.race([closed,pause(3000,undefined,{ref:false})]);
        }
        if(running())chrome.kill('SIGKILL');
      }
      for(const stream of chrome.stdio)stream?.destroy();
    }
  };
}
export async function page(api,url) {
  const {targetId}=await api.send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await api.send('Target.attachToTarget',{targetId,flatten:true});
  const command=(method,params)=>api.send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await command('Page.enable');
  await command('Page.navigate',{url});
  return {command,evaluate,targetId};
}


