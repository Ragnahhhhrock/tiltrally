const { chromium } = require('playwright');
(async()=>{const b=await chromium.launch();
for (const [v,w,h,out] of [['L',1280,720,'thumbL'],['P',1080,1920,'thumbP']]){
 for (const dsf of v==='L'?[1,1.5]:[1]){const p=await b.newPage({viewport:{width:w,height:h},deviceScaleFactor:dsf});
 await p.goto('http://127.0.0.1:8767/thumbnail/thumb.html?v='+v);await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(500);
 await p.screenshot({path:`./${out}${dsf>1?'@hd':''}.png`});await p.close();}}
await b.close();})();
