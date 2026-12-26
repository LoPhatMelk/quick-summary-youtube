import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {launch,page} from './chrome-test.mjs';

const chrome=await launch();
try {
  const {id}=await chrome.send('Extensions.loadUnpacked',{path:resolve(process.argv[2])});
  const panel=await page(chrome,`chrome-extension://${id}/panel.html`);
  await panel.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    globalThis.abortedModels = 0;
    Object.defineProperty(globalThis, 'LanguageModel', {value: {
      availability: async () => localStorage.testModel ?? 'unavailable',
      create: ({ signal }) => new Promise((resolve,reject) => {
        signal.addEventListener('abort',() => { globalThis.abortedModels++; reject(signal.reason); },{once:true});
      })
    }});
  `});
  const waitFor=async(expression)=>{
    for(let i=0;i<50;i++){
      const value=await panel.evaluate(expression).catch(()=>false);
      if(value)return value;
      await setTimeout(100);
    }
    assert.fail('Condition failed: '+expression);
  };
  await waitFor('!!document.querySelector("#queue")');
  const windowId=await panel.evaluate('chrome.windows.getCurrent().then(window=>window.id)');
  const key='queue:'+windowId;
  const keySource=JSON.stringify(key);
  const request=(id,requestId)=>({id,windowId,requestId,title:id});
  const complete=(item,summary)=>({...item,result:{id:item.id,title:item.id,summary,verdict:'delivers',reason:'Matched.',jump:null}});
  const write=entries=>panel.evaluate(`chrome.storage.session.set({[${keySource}]:${JSON.stringify(entries)}}).then(()=>true)`);
  const stored=()=>panel.evaluate(`chrome.storage.session.get(${keySource}).then(value=>value[${keySource}])`);
  const count=n=>`document.querySelectorAll('#queue .card').length===${n}`;
  const dismiss=async index=>{
    const point=await panel.evaluate(`(() => {
      const button=document.querySelectorAll('#queue button[data-field="dismiss"]')[${index}];
      button.scrollIntoView({block:"nearest"});
      const rect=button.getBoundingClientRect();
      return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
    })()`);
    for(const type of ['mousePressed','mouseReleased']) {
      await panel.command('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
    }
  };
  const legacy=complete(request('jNQXAC9IVRw'), 'Legacy recap');
  const remaining=complete(request('RD_Jwka9NaY','second'), 'Keep this recap');
  const queued=request('aqz-KE-bpKQ','queued');
  await write([legacy,remaining,queued]);
  await waitFor(count(3));
  await dismiss(0);
  await waitFor(count(2));
  assert.deepEqual(await stored(),[remaining,queued]);
  await panel.command('Page.reload');
  await waitFor(count(2));
  await dismiss(1);
  await waitFor(count(1));
  assert.deepEqual(await stored(),[remaining]);
  console.log('Dismissed a saved legacy recap and a queued recap. The other card survived reopening the panel.');

  await panel.evaluate("localStorage.testModel='available'");
  await panel.command('Page.reload');
  await waitFor(count(1));
  const running=request(legacy.id,'running');
  await write([remaining,running]);
  await waitFor("document.querySelectorAll('#queue .card').length===2 && document.querySelector('#queue').textContent.includes('Getting captions')");
  await dismiss(1);
  await waitFor(count(1));
  await waitFor('globalThis.abortedModels===1');
  assert.deepEqual(await stored(),[remaining]);
  const replacement=complete(request(legacy.id,'replacement'),'New recap');
  await write([remaining,replacement]);
  await waitFor(count(2));
  await panel.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({type:'save-summary',request:running,result:legacy.result})})`);
  await panel.evaluate(`chrome.runtime.sendMessage(${JSON.stringify({type:'dismiss-summary',request:running})})`);
  assert.deepEqual(await stored(),[remaining,replacement]);
  await dismiss(0);
  await waitFor(count(1));
  await dismiss(0);
  await waitFor(count(0));
  await waitFor("!document.querySelector('#status').hidden && document.querySelector('#status-text').textContent.includes('Right-click')");
  assert.deepEqual(await stored(),[]);
  console.log('Dismissing active work aborted it. Late messages did not change a re-added recap, and clearing the last card restored the empty state.');
} finally { await chrome.close(); }
