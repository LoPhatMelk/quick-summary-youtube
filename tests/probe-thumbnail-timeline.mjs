import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {setTimeout} from 'node:timers/promises';
import {launch,page} from './chrome-test.mjs';

const chrome=await launch();
try {
  await chrome.send('Extensions.loadUnpacked',{path:resolve(process.argv[2])});
  const p=await page(chrome,'https://www.youtube.com/results?search_query=me+at+the+zoo+jawed');
  await p.command('Emulation.setDeviceMetricsOverride',{width:1320,height:1480,deviceScaleFactor:1,mobile:false});
  await chrome.send('Target.activateTarget',{targetId:p.targetId});
  let point;
  for(let attempt=0;attempt<66&&!point;attempt++){
    await setTimeout(180);
    point=await p.evaluate(`(() => {
      const anchor=document.querySelector('a#thumbnail[href*="RD_Jwka9NaY"]');
      if(!anchor?.closest('ytd-video-renderer')?.data?.inlinePlaybackEndpoint)return null;
      const r=anchor.getBoundingClientRect();
      return r.width ? {x:r.left+r.width/2,y:r.top+r.height/2} : null;
    })()`);
  }
  assert.ok(point,'YouTube did not render the test thumbnail with a native preview endpoint');
  const move=point=>p.command('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
  const click=async point=>{
    await p.command('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await p.command('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  };
  const clickOnly=process.argv.includes('--click-only');
  const visiblePreview=()=>p.evaluate(`[...document.querySelectorAll('ytd-video-preview')].some(player=>player.checkVisibility() && !player.querySelector('video')?.paused)`);
  if(clickOnly){
    await move(point);
    await setTimeout(1550);
    assert.equal(await visiblePreview(),false,'Hovering alone must leave the thumbnail idle');
  }
  await click(point);
  if (process.argv.includes('--old-clicks')) {
    await move({x:30,y:108});
    await setTimeout(300);
    await click(point);
  }
  await setTimeout(1400);
  assert.ok(await p.evaluate("!!document.querySelector('ytd-video-preview[data-quick-summary-next]')"));
  const layout=await p.evaluate(`(() => {
    const host=document.querySelector('ytd-video-preview[data-quick-summary-next]');
    const items=[...host.querySelectorAll('*')].filter(el=>/progress|timeline|scrub|tooltip|storyboard|quick-summary-seek/i.test(el.getAttribute('class')||''));
    return items.filter(el=>el.checkVisibility()).map(el=>({cls:el.getAttribute('class'),role:el.getAttribute('role'),r:JSON.parse(JSON.stringify(el.getBoundingClientRect()))})).filter(({r})=>r.width&&r.height).map(({cls,role,r})=>({cls,role,x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)}));
  })()`);
  console.log('Visible timeline elements',layout);
  const bar=layout.find(item=>item.cls==='quick-summary-seek') ?? layout.find(item=>item.cls==='ytp-progress-bar') ?? layout.find(item=>item.role==='slider') ?? layout.find(item=>/progress/i.test(item.cls)&&item.w>100);
  assert.ok(bar);
  const seek={x:bar.x+bar.w*.7,y:bar.y+Math.round(bar.h/2)};
  const read=()=>p.evaluate(`(() => {
    const host=document.querySelector('ytd-video-preview[data-quick-summary-next]');
    const video=host?.querySelector('video');
    const details=[...host?.querySelectorAll('*') ?? []].filter(el=>el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&/tooltip|storyboard|scrub|preview.*thumbnail/i.test(el.getAttribute('class')||'')&&el.getBoundingClientRect().width>10);
    const link=host?.querySelector('a.ytdVideoPreviewMediaContainerLink');
    return {visible:host?.checkVisibility(),time:video?.currentTime,paused:video?.paused,muted:video?.muted,
      videoId:link?.href && new URL(link.href).searchParams.get('v'),
      details:details.map(el=>[el.getAttribute('class'),el.textContent.trim().slice(0,25)])};
  })()`);
  await move(seek);
  await setTimeout(650);
  const hovered=await read();
  await move({x:30,y:108});
  await setTimeout(700);
  const left=await read();
  console.log('Hovering timeline',hovered);
  console.log('Pointer moved away',left);
  assert.ok(left.visible && !left.paused && left.time>hovered.time+.3,'Preview must stay playing');
  if(!process.argv.includes('--observe')) {
    const hasHoverOverlay=({details})=>details.some(([cls])=>/tooltip|storyboard/i.test(cls));
    assert.ok(hasHoverOverlay(hovered),'Show the timestamp when hovering');
    assert.ok(!hasHoverOverlay(left),'Clear the timestamp when leaving');
    if(!process.argv.includes('--check-stop-size')) {
      assert.equal(left.muted,false,'Sound should be enabled inside the globally muted test browser');
    }
    if(bar.cls==='quick-summary-seek') {
      assert.ok(hovered.details.some(([cls,text])=>cls==='quick-summary-time-tooltip' && text.includes(':')),
        'The extension must display the time under the pointer');
    }
    const otherId='jNQXAC9IVRw';
    const other=await p.evaluate(`(() => {
      const r=document.querySelector('a#thumbnail[href*="${otherId}"]').getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`);
    const waitForPreview=async id=>{
      for(let i=0;i<30;i++) {
        await setTimeout(145);
        const state=await read();
        if(state.visible && state.videoId===id && !state.paused && state.time>.05) return state;
      }
      assert.fail('Preview should show '+id);
    };
    const url=await p.evaluate('location.href');
    const testFullscreen=process.argv.includes('--fullscreen');
    if(!testFullscreen && (process.argv.includes('--check-stop-size') || clickOnly)){
      const stop=await p.evaluate(`(() => {
        const button=document.querySelector('.quick-summary-stop-preview');
        const r=button.getBoundingClientRect();
        const seek=button.parentElement.querySelector('[role=slider]').getBoundingClientRect();
        const x=r.x+r.width/2,y=r.y+r.height/2;
        return {x,y,width:r.width,height:r.height,aboveTimeline:r.bottom<=seek.top,hit:document.elementFromPoint(x,y)===button};
      })()`);
      assert.ok(stop.width>=64 && stop.height>=40 && stop.aboveTimeline && stop.hit,JSON.stringify(stop));
      await click({x:stop.x,y:stop.y});
      if(clickOnly){
        await setTimeout(1450);
        assert.equal(await visiblePreview(),false,'Stop must stay stopped with the pointer still inside the thumbnail');
        await move({x:30,y:108});
        await move(point);
        await setTimeout(1400);
        assert.equal(await visiblePreview(),false,'Hovering again must not restart a stopped preview');
        console.log('Hovering alone, leaving the pointer over Stop, and hovering again all left playback stopped.');
      }
      await move({x:30,y:108});
      await setTimeout(250);
      assert.ok(!(await read()).visible);
      assert.equal(await p.evaluate('location.href'),url);
      await click(point);
      await waitForPreview('RD_Jwka9NaY');
      console.log(`The ${stop.width}×${stop.height} Stop button is above the timeline and dismisses the preview.`);
    }
    await click(other);
    await waitForPreview(otherId);
    assert.equal(await p.evaluate('location.href'),url);
    assert.equal(await p.evaluate("document.querySelector('a#thumbnail[href*=RD_Jwka9NaY]').hasAttribute('data-quick-summary-next')"),false);
    await click(point);
    await waitForPreview('RD_Jwka9NaY');
    assert.equal(await p.evaluate('location.href'),url);
    assert.ok(!(await chrome.send('Target.getTargets')).targetInfos.some(tab=>tab.url.endsWith('/panel.html')));
    if(testFullscreen){
      const button=()=>p.evaluate(`(() => {
        const element=document.querySelector('.quick-summary-fullscreen');
        const r=element.getBoundingClientRect();
        return {x:r.x+r.width/2,y:r.y+r.height/2,label:element.textContent};
      })()`);
      const fullscreen=()=>p.evaluate(`(() => {
        const target=document.fullscreenElement;
        if(!target)return null;
        const media=target.querySelector('video');
        const chain=[];
        for(let el=media;el&&el!==target.parentElement;el=el.parentElement){
          const r=el.getBoundingClientRect(), css=getComputedStyle(el);
          chain.push([el.tagName,el.id,el.className,Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height),css.objectFit]);
        }
        return {name:target.tagName, width:innerWidth,height:innerHeight,chain};
      })()`);
      assert.equal((await button()).label,'Full screen');
      if(process.argv.includes('--top-left-button')){
        const position=await p.evaluate(`(() => {
          const button=document.querySelector('.quick-summary-fullscreen');
          const host=button.closest('ytd-video-preview');
          const r=button.getBoundingClientRect(), h=host.getBoundingClientRect();
          const badge=getComputedStyle(host,'::after');
          const badgeBottom=['top','lineHeight','paddingTop','paddingBottom'].reduce((sum,key)=>sum+parseFloat(badge[key]),0);
          return {left:r.left-h.left,top:r.top-h.top,badgeBottom,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button};
        })()`);
        assert.ok(Math.abs(position.left-7)<1&&position.top>position.badgeBottom&&position.top-position.badgeBottom<10&&position.hit, JSON.stringify(position));
        console.log('The Full screen button is aligned just below the preview message and is clickable.');
      }
      const before=await read();
      await click(await button());
      let screen;
      for(let i=0;i<24;i++){await setTimeout(105);screen=await fullscreen();if(screen)break;}
      console.log('Full screen layout', screen);
      assert.equal(screen?.name,'YTD-VIDEO-PREVIEW');
      assert.equal((await button()).label,'Exit full screen');
      await setTimeout(700);
      const expanded=await read();
      assert.ok(expanded.time>before.time+.5 && !expanded.paused && expanded.videoId===before.videoId);
      const [, , ,x,y,width,height,fit]=screen.chain[0];
      assert.ok(Math.abs(x)<5 && Math.abs(y)<5 && width>=screen.width-5 && height>=screen.height-5 && ['contain','scale-down',''].includes(fit),'The video should be sized to the screen with its aspect ratio preserved');
      assert.equal(await p.evaluate('location.href'),url);
      await click(await button());
      for(let i=0;i<20;i++){
        await setTimeout(100);
        if(!await fullscreen() && (await button()).label==='Full screen')break;
      }
      assert.equal(await fullscreen(),null);
      assert.equal((await button()).label,'Full screen');
      assert.ok((await read()).time>=expanded.time);
      await click(point);
      await setTimeout(350);
      assert.equal(await visiblePreview(),false);
      assert.equal(await p.evaluate('location.href'),url);
      await click(point);
      await waitForPreview('RD_Jwka9NaY');
      await click(await button());
      for(let i=0;i<20 && !await fullscreen();i++) await setTimeout(100);
      const secondScreen=await fullscreen();
      assert.ok(secondScreen);
      await click({x:secondScreen.width/2,y:secondScreen.height/2});
      for(let i=0;i<20 && await fullscreen();i++) await setTimeout(100);
      assert.equal(await fullscreen(),null);
      assert.equal(await visiblePreview(),false);
      assert.equal(await p.evaluate('location.href'),url);
      console.log('The button entered and exited full screen with continuous playback. Clicking the video again stopped it in place.');
      if(process.argv.includes('--open-video')){
        const watchId='RD_Jwka9NaY';
        const readOpenLink=()=>p.evaluate(`(() => {
          const link=document.querySelector('.quick-summary-open-video');
          const r=link.getBoundingClientRect();
          const first=link.previousElementSibling.getBoundingClientRect();
          const x=r.x+r.width/2,y=r.y+r.height/2;
          return {x,y,hit:document.elementFromPoint(x,y)===link,label:link.textContent,
            nextToFullscreen:Math.abs(first.top-r.top)<1&&r.left>=first.right,
            href:link.href};
        })()`);
        for(const expand of [false,true]){
          let watchPoint=point;
          if(expand){
            await p.evaluate('history.back(); true');
            watchPoint=null;
            for(let i=0;i<35&&!watchPoint;i++){
              await setTimeout(150);
              watchPoint=await p.evaluate(`(() => {
                if(location.href!==${JSON.stringify(url)})return null;
                const thumb=document.querySelector('a#thumbnail[href*="${watchId}"]');
                if(!thumb?.closest('ytd-video-renderer')?.data?.inlinePlaybackEndpoint)return null;
                const r=thumb.getBoundingClientRect();
                return r.height?{x:r.x+r.width/2,y:r.y+r.height/2}:null;
              })()`);
            }
            assert.ok(watchPoint);
            await setTimeout(300);
          }
          assert.equal(await p.evaluate('location.href'),url);
          await click(watchPoint);
          await waitForPreview(watchId);
          if(expand){
            await click(await button());
            for(let i=0;i<20 && !await fullscreen();i++) await setTimeout(100);
            assert.ok(await fullscreen());
          }
          const open=await readOpenLink();
          assert.ok(open.hit && open.nextToFullscreen && open.label==='Open video',JSON.stringify(open));
          assert.equal(new URL(open.href).searchParams.get('v'),watchId);
          await click(open);
          let watchPage;
          for(let i=0;i<36;i++){
            await setTimeout(155);
            watchPage=await p.evaluate("location.pathname==='/watch' && !!document.querySelector('ytd-watch-flexy') && !document.fullscreenElement");
            if(watchPage)break;
          }
          assert.ok(watchPage);
          assert.equal(await p.evaluate('new URL(location.href).searchParams.get("v")'),watchId);
          assert.equal(await visiblePreview(),false);
          console.log(`Open video took the same tab from ${expand?'full screen':'the thumbnail'} to the normal YouTube watch page.`);
        }
      }
      process.exitCode=0;
    }else{
    await click(point);
    for(let i=0;i<25 && await p.evaluate('location.href')===url;i++) await setTimeout(110);
    assert.equal(await p.evaluate('new URL(location.href).searchParams.get("v")'),'RD_Jwka9NaY');
    console.log('Clicking A, B, and A played each in place without queuing a recap. Clicking A again opened the video.');
    }
  }
}finally{await chrome.close()}
