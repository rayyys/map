/**
 * anim-probe.js —— 浏览器侧的动画几何取证件（v28）
 *
 * 为什么要有这个文件：`chart.spec.js` 的断言全在**纯函数层**。它们能证明
 * 「spec 里写了 barWidth:'56%'」，但不能证明「屏幕上那根柱子画在 x=? 、有没有越过坐标轴」。
 * 前两轮凡涉及观感的问题（割裂、出界）我都只能靠猜 + 事后像素反推，而反推要先**假设**绘图区在哪 ——
 * 假设本身就是误差源。第一次像素取证我按 grid {left:12,right:14,top:30,bottom:12} 认定
 * 绘图区底边在 y=435，于是报出「越界 0 像素」；可同一批数据里柱子其实停在 y=418，
 * 那 17px 的差说明我的矩形是错的，"0 越界"这条结论跟着作废。
 *
 * 所以这一版**不做几何假设**，也不再去像素里找轴线 ——
 * v28 第 2 版实测过两种标定都会坏：窄容器下一次标定出 y 轴在 x=387（那是图中间的网格线）、
 * 另一次直接返回 x=-1（一行近灰像素都没找到），于是那一轮的「越界 546 像素」是噪声不是结果。
 * 改用的基准只依赖柱子自身：**静止态柱子的底边就是 x 轴基线**（它们本来就坐在轴上）。
 * 于是流程变成「先采 120ms 静止态 → 再点 → 再采 1100ms」，越界量相对静止态算，与视口宽窄无关。
 * 用「有彩色掩码」（max(r,g,b)-min(r,g,b) >= 40）只留柱子：轴/刻度/文字都是近灰的会被排除。
 * ⚠ 采样步长 2px，所以 1px 级的越界本来就测不到，判据阈值请一律按 2px 起算。
 *
 * 关于为什么走像素而不是直接读 zrender：本想把 echarts 实例从页面里捞出来，
 * `chart.getZr().storage.getDisplayList()` 一帧帧问真实包围盒（更准）。实测**捞不到**：
 * uni-app H5 的 DOM 节点上没有 `__vueParentComponent`（只有 `__uniDataset/__wxsProps`），
 * `window.echarts` 也不存在（模块内 import），`_echarts_instance_` 属性只是个 id，实例表在模块作用域里。
 * 想拿到它就得往 lab.vue 加 dev-only 后门 —— 那是把测试的成本转嫁给产品代码，本件刻意不加。
 *
 * 用法（不 import 进应用，是丢给浏览器 Console 执行的整段字符串）：
 *   1. `npm run dev:h5`，打开页面；
 *   2. 先设 `window.__animSel` 再跑 `build()` 出来的那段（脚本自己读它）：
 *        ''              = 只测静止态（对照基线，不点击）
 *        '.tr.drillable' = 下钻
 *        '.chart-back'   = 退层
 *      ⚠ 跑之前必须确认页面**在目标层的上一层**：曾在第 2 层点第 1 行，命中 self_loop
 *      被阻止，整轮曲线平直（ink 恒定）却差点被当成「动画没生效」的证据。
 *      先读 `document.querySelector('.chart-back').textContent`：写着「已在最上层」才是顶层。
 *   3. 返回一个 JSON，判据都是硬数字（box 一律是 [左, 上, 右, 下]，单位 CSS px）：
 *      - outBelowPx / outLeftPx / outRightPx > 0 → 柱子越过坐标轴（几像素、第几帧，见 outBelowAt）
 *        静止态柱底就是基线，所以 outBelowPx 是「比静止时更低」的净量，不需要知道 grid 数值
 *      - bandsHead !== bandsTail → 中途图形数对不上终态，这就是「割裂」的可数定义；
 *        本版关掉了分裂补间，预期**首帧起就等于 bandsTail**（这条比 peakInk 可靠：
 *        整层淡入会让 ink 冲高到 175% 却仍是连贯的一坨，光看墨量分不出「挤着」和「各自长高」）
 *      - peakInk / restInk → 中途叠加系数（只作旁证）
 *      - durMs → 最后一帧仍在变的时刻，用来核对动画时长是否真按 duration 走
 *      - restRuns / tail.runs → 每根柱的 [中心 x, 宽]，静止态用来核对是否压在类目刻度上
 */

export const PROBE = `(async()=>{
const SEL=(window.__animSel||''),REST=120,MS=1100,STEP=2;
const cv=document.querySelector('#chart-dom canvas');
if(!cv)return JSON.stringify({err:'NO_CANVAS'});
const rc=cv.getBoundingClientRect();
if(rc.width<50)return JSON.stringify({err:'ZERO_SIZE'});
const W=cv.width,H=cv.height,dpr=W/rc.width,ctx=cv.getContext('2d');
/* 只认有彩色：轴/刻度/文字都是近灰的，会被这条掩码排除（注：build() 把换行压成一行，注释只能用块注释） */
const isBar=(d,i)=>d[i+3]>150&&Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>=40;
const stat=()=>{const d=ctx.getImageData(0,0,W,H).data;let ink=0,minX=1e9,minY=1e9,maxX=-1,maxY=-1;
const col=new Array(Math.ceil(W/STEP)).fill(0);
for(let y=0;y<H;y+=STEP)for(let x=0;x<W;x+=STEP){if(!isBar(d,(y*W+x)*4))continue;ink++;const X=x/dpr,Y=y/dpr;
if(X<minX)minX=X;if(Y<minY)minY=Y;if(X>maxX)maxX=X;if(Y>maxY)maxY=Y;col[x/STEP]++}
const runs=[];let s=-1;
for(let k=0;k<=col.length;k++){const on=k<col.length&&col[k]>=3;
if(on&&s<0)s=k;if(!on&&s>=0){if(k-s>=3)runs.push([Math.round((s+k)*STEP/2/dpr),Math.round((k-s)*STEP/dpr)]);s=-1}}
const b=ink?[Math.round(minX),Math.round(minY),Math.round(maxX),Math.round(maxY)]:[-1,-1,-1,-1];
return {ink:ink,runs:runs,box:b}};
/* 三段式：静止基线 → 触发 → 动画期。基线来自柱子自己，不来自我对 grid 参数的记忆 */
const rest=[];let rt=performance.now();
await new Promise(r=>{const f=()=>{const s=stat();s.t=Math.round(performance.now()-rt);rest.push(s);
if(performance.now()-rt<REST)requestAnimationFrame(f);else r()};f()});
const R=rest[rest.length-1];
const left=Math.min.apply(null,rest.map(f=>f.box[0]));
const topp=Math.min.apply(null,rest.map(f=>f.box[1]));
const right=Math.max.apply(null,rest.map(f=>f.box[2]));
const bottom=Math.max.apply(null,rest.map(f=>f.box[3]));
const fin=fr=>{const A=fr[0],Z=fr[fr.length-1];let outBelow=0,atB=0,outLeft=0,atL=0,outRight=0,dur=0;
fr.forEach(f=>{const db=f.box[3]-bottom,dl=left-f.box[0],dr=f.box[2]-right;
if(db>outBelow){outBelow=db;atB=f.t}if(dl>outLeft){outLeft=dl;atL=f.t}if(dr>outRight)outRight=dr;
if(Math.abs(f.ink-R.ink)>R.ink*0.01||Math.abs(f.box[1]-R.box[1])>2)dur=f.t});
const pk=Math.max.apply(null,fr.map(f=>f.ink));
return JSON.stringify({sel:SEL,canvasCss:[Math.round(rc.width),Math.round(rc.height)],dpr:Math.round(dpr*100)/100,
restBase:{left:left,top:topp,right:right,bottom:bottom},nRest:rest.length,restInk:R.ink,restN:R.runs.length,restRuns:R.runs,
head:{t:A.t,ink:A.ink,n:A.runs.length,box:A.box},tail:{t:Z.t,ink:Z.ink,n:Z.runs.length,box:Z.box,runs:Z.runs},
nFrames:fr.length,durMs:dur,bandsHead:A.runs.length,bandsTail:Z.runs.length,
outBelowPx:outBelow,outBelowAt:atB,outLeftPx:outLeft,outLeftAt:atL,outRightPx:outRight,
touchTopPx:Math.max.apply(null,fr.map(f=>topp-f.box[1])),
peakInk:pk,minInk:Math.min.apply(null,fr.map(f=>f.ink)),peakRatio:R.ink?Math.round(pk/R.ink*100)/100:null,
frames:fr.filter((f,i)=>i%4===0).map(f=>[f.t,f.ink,f.runs.length,f.box[1],f.box[3]])})};
if(SEL){const el=document.querySelector(SEL);
if(!el)return JSON.stringify({err:'NO_TARGET:'+SEL,drillables:document.querySelectorAll('.tr.drillable').length,
back:document.querySelector('.chart-back')?document.querySelector('.chart-back').textContent:'-'});
let resolve;const pr=new Promise(r=>resolve=r);const fr=[];let t0=performance.now();
const snap=()=>{const s=stat();s.t=Math.round(performance.now()-t0);fr.push(s);
if(performance.now()-t0<MS)requestAnimationFrame(snap);else resolve(fin(fr))};
el.click();requestAnimationFrame(snap);return pr}
return fin(rest)})()`

/** 取脚本本体：把多行模板压成一行（里面的注释全是块注释，压行不会吞代码） */
export function build() {
	return PROBE.replace(/\r?\n/g, ' ')
}
