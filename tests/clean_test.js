const E=require('../engine.js');
const ph=require('./phrases.json').concat(require('./conv.json').map(x=>x.as||x.text||x[0]||x).filter(x=>typeof x==='string'));
const ben=s=>s.replace(/ৰ/g,'র').replace(/ৱ/g,'ওয়');
const clean=s=>s.replace(/র/g,'ৰ');
const tr=t=>E.gtxOne(t,'as','en',fetch);
(async()=>{let same=0,sameClean=0,n=0,diffs=[];
for(const p of ph){ if(!/[ৰৱ]/.test(p))continue; n++;
 const [a,b,c]=await Promise.all([tr(p),tr(ben(p)),tr(clean(ben(p)))]);
 const f=(x,y)=>E.wordF1(x,y);
 const fb=f(a,b),fc=f(a,c); if(fb>=.8)same++; if(fc>=.8)sameClean++;
 if(fc<.8||fb<.8) diffs.push({p:p.slice(0,40),orig:a.slice(0,60),ben:b.slice(0,60),cleaned:c.slice(0,60),fb:+fb.toFixed(2),fc:+fc.toFixed(2)});}
console.log({n,bengaliSpellingStillSame:same,afterCleanSame:sameClean});console.log(diffs.slice(0,6));})();
