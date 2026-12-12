const E=require('../engine.js');
const tr=t=>E.gtxOne(t,'as','en',fetch);
(async()=>{
const cases=[['মোৰ ককাই আজি ঘৰলৈ আহিব','ককাই','Kokai'],['আমি জর্হাটত থাকোঁ','জর্হাট','Jorhat'],['মা, মই বজাৰলৈ গৈছোঁ','বজাৰ','market'],['ৰিশৱে মোক ফোন কৰিছিল','ৰিশৱ','Rishav']];
for(const [s,w,en] of cases){const r=s.replace(new RegExp(w,'g'),en);console.log(s,'=>',await tr(s),'|',r,'=>',await tr(r));}
})();
