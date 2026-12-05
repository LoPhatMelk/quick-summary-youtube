import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
import {mkdir} from 'node:fs/promises';
export async function launch() {
  const runtime = resolve(homedir(), '.local/share/quick-summary-youtube');
  const profile = resolve(runtime, 'profiles', process.env.QUICK_SUMMARY_TEST_PROFILE || 'verification');
  await mkdir(profile, {recursive:true,mode:0o700});
  const executable = process.env.QUICK_SUMMARY_CHROME || resolve(runtime, 'browser/opt/google/chrome/chrome');
  const chrome = spawn(executable,
    ['--headless','--remote-debugging-pipe','--enable-unsafe-extension-debugging','--no-first-run',
    '--disable-default-apps','--no-default-browser-check','--mute-audio','--autoplay-policy=user-gesture-required',
    '--user-data-dir='+profile,'about:blank'],
    {stdio:['ignore','ignore','pipe','pipe','pipe'], windowsHide:true});
  chrome.on('error', error => { console.error(error.message); });
  chrome.stdio[2].resume();
  const cbs=new Map(); const listeners=[]; let sequence=0, buffer='';
  chrome.stdio[4].on('data',data=>{buffer+=data; const messages=buffer.split('\0'); buffer=messages.pop(); for(const msg of messages){if(!msg)continue; const event=JSON.parse(msg); if(event.method)for(const fn of listeners)fn(event); const {id,result,error}=event; const cb=cbs.get(id);if(cb){cbs.delete(id);error?cb.reject(new Error(error.message)):cb.resolve(result)}}});
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++sequence; cbs.set(id,{resolve,reject});
    chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    setTimeout(()=>{if(cbs.delete(id))reject(new Error(method+' timed out'))},30000).unref()
  });
  return {send,on:fn=>listeners.push(fn),close:async()=>{try{await send('Browser.close')}catch{} chrome.kill()}};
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


