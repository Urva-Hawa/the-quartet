"use strict";
// Model resting tremor pada pergelangan tangan, Table 2, Sensors 2023;23:8621.
// Gunakan HANYA fitur yang benar-benar diproses sesuai metode penelitian.
const REST_MODEL = Object.freeze({a:9.522,b:-5.949,c:0.089});
const G = 9.80665;
const MODEL_LIMITS = [0.5,2.5,3.5].map(s => ((s-REST_MODEL.b)/REST_MODEL.a)**(1/REST_MODEL.c));
const PILOT_LIMITS = [10.94,29.71,54.29];
const LABELS = ["Normal","Ringan","Sedang","Berat"];
const COLORS = ["#4A8F8C","#9A7800","#C46C17","#B91C1C"];
const PROTOCOL = "rest_wrist_3_12hz_v1";
const MAX_POINTS = 25, INTERVAL = 2000, STALE_MS = 12000;
const byId = id => document.getElementById(id);
function number(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
}
const nonnegative = v => {const n=number(v);return n!==null && n>=0 ? n:null;};
function classify(v, limits) {
  if (v===null || !Number.isFinite(v) || v<0) return -1;
  return v<limits[0]?0:v<limits[1]?1:v<limits[2]?2:3;
}
function scoreModel(t) {return Math.min(4,Math.max(0,Math.round(REST_MODEL.a*t**REST_MODEL.c+REST_MODEL.b)));}
function diagnosis(sample, series, method) {
  if (method === "journal") {
    const t = nonnegative(sample.tremor_mean_accel_g);
    if (sample.tremor_protocol !== PROTOCOL || t===null)
      return {category:-1,detail:"Butuh fitur mean acceleration (g), filter 3–12 Hz, protokol resting."};
    return {category:classify(t,MODEL_LIMITS),detail:"T = "+t.toFixed(4)+" g • skor model "+scoreModel(t)+"/4 (estimasi)"};
  }
  const window = series.slice(-MAX_POINTS);
  if (window.length < MAX_POINTS || window.some(s=>nonnegative(s.gyro_dps)===null))
    return {category:-1,detail:"Kalibrasi awal / pengumpulan "+window.length+"/"+MAX_POINTS+" sampel unik"};
  const mean = window.reduce((sum,s)=>sum+s.gyro_dps,0)/window.length;
  return {category:classify(mean,PILOT_LIMITS),detail:"Rata-rata gyro 25 sampel: "+mean.toFixed(2)+" °/s • ambang empiris"};
}
if (typeof module !== "undefined") module.exports={MODEL_LIMITS,PILOT_LIMITS,classify,scoreModel,diagnosis,PROTOCOL};
if (typeof document !== "undefined") {
let simulated=false, accessCode="", generation=0, lastRn=null, lastNewAt=0, seenNew=false;
let chartData=[], records=[], charts=[], timer=null, busy=false, controller=null, lastSample=null;
const simMeans=[5.82,16.06,43.36,65.22], simAcc=[.28,.60,1.33,1.39], simT=[.004,.08,.45,1.05];
function endpoint() {
  if(location.hostname.endsWith(".github.io")){
    const configured=String(window.ONLINE_BACKEND||"").trim();
    if (!configured) throw Error("Isi ONLINE_BACKEND pada config.js setelah Render deploy.");
    const u=new URL(configured);
    if(u.protocol!=="https:") throw Error("Alamat server online harus HTTPS.");
    return u.origin+"/antares";
  }
  return new URL("./antares",location.href).href;
}
function text(id,value){byId(id).textContent=value;}
function status(value){text("statusBadge",value);}
function fmt(v, digits, unit) {return v===null||v===undefined?"—":v.toFixed(digits)+" "+unit;}
function updateNote(){
 const method=byId("method").value;
 text("methodNote",method==="journal"
 ? "Jurnal: T < 0,012545 g (skor model 0); 0,012545–<0,260974 g (ringan); 0,260974–<0,917161 g (sedang); ≥0,917161 g (berat). Model belum divalidasi pada alat ini."
 : "Ambang uji gyro: <10,94; 10,94–<29,71; 29,71–<54,29; ≥54,29 °/s. Rata-rata 25 sampel unik. Bukan batas normal klinis.");
}
function initCharts(){
 if(typeof Chart==="undefined"){status("Chart.js belum dimuat");return;}
 const ds=(label,color,axis)=>({label,data:[],borderColor:color,yAxisID:axis,tension:.25,pointRadius:2,spanGaps:false});
 const common={responsive:true,maintainAspectRatio:false,animation:false};
 charts=[
 new Chart(byId("tremorChart"),{type:"line",data:{labels:[],datasets:[ds("dyn_accel (m/s²)","#52589C","acc"),ds("gyro_dps (°/s)","#838BCC","gyro"),ds("piezo (%)","#D46A9E","piezo")]},options:{...common,scales:{acc:{position:"left",title:{display:true,text:"m/s²"},beginAtZero:true},gyro:{position:"right",title:{display:true,text:"°/s"},beginAtZero:true,grid:{drawOnChartArea:false}},piezo:{position:"right",title:{display:true,text:"%"},min:0,max:100,grid:{drawOnChartArea:false}}}}}),
 new Chart(byId("angleChart"),{type:"line",data:{labels:[],datasets:[ds("Roll (°)","#4A8F8C","y"),ds("Pitch (°)","#B8AEE3","y")]},options:common})
 ];
}
function updateCharts(){
 if(!charts.length)return;
 const keys=[["dyn_accel","gyro_dps","piezo_pct"],["roll","pitch"]];
 charts.forEach((c,i)=>{c.data.labels=chartData.map(s=>s.timestamp);keys[i].forEach((k,j)=>c.data.datasets[j].data=chartData.map(s=>s[k]));c.update("none");});
}
function clearIndicator(detail="Belum ada data"){
 text("modeVal","—");byId("modeVal").style.color="#6B71A8";text("modeDetail",detail);
}
function reset(){
 generation++; if(controller){controller.abort();controller=null;} busy=false;
 chartData=[];records=[];lastSample=null;lastRn=null;lastNewAt=0;seenNew=false;
 ["dynAccelVal","gyroDpsVal","piezoPctVal","piezoMvVal","rollVal","pitchVal"].forEach(id=>text(id,"—"));
 text("lastUpdate","Update: —");clearIndicator();updateCharts();
}
function render(sample, append, classifyNow=true){
 text("dynAccelVal",fmt(sample.dyn_accel,2,"m/s²"));text("gyroDpsVal",fmt(sample.gyro_dps,1,"°/s"));
 text("piezoPctVal",fmt(sample.piezo_pct,1,"%"));text("piezoMvVal",fmt(sample.piezo_mv,0,"mV"));
 text("rollVal",fmt(sample.roll,1,"°"));text("pitchVal",fmt(sample.pitch,1,"°"));
 text("lastUpdate",(simulated?"SIMULASI: ":"Data terakhir: ")+sample.timestamp);
 if(append){chartData.push(sample);if(chartData.length>MAX_POINTS)chartData.shift();}
 lastSample=sample;
 if(classifyNow){
   const result=diagnosis(sample,chartData,byId("method").value);
   if(result.category<0)clearIndicator(result.detail);
   else {text("modeVal",LABELS[result.category]);byId("modeVal").style.color=COLORS[result.category];text("modeDetail",result.detail);}
   if(append)records.push({...sample,source:simulated?"SIMULASI":"ANTARES",method:byId("method").value,category:result.category<0?"belum_dinilai":LABELS[result.category],detail:result.detail});
 }else clearIndicator("Menunggu data sensor baru; nilai terakhir bukan status saat ini.");
 updateCharts();
}
function sampleFrom(raw){
 const s={
 rn:typeof raw.rn==="string"?raw.rn:null,
 timestamp:String(raw.timestamp||"Waktu tidak tersedia"),
 roll:number(raw.roll),pitch:number(raw.pitch),dyn_accel:nonnegative(raw.dyn_accel),gyro_dps:nonnegative(raw.gyro_dps),
 piezo_pct:nonnegative(raw.piezo_pct),piezo_mv:nonnegative(raw.piezo_mv),
 tremor_mean_accel_g:nonnegative(raw.tremor_mean_accel_g),tremor_protocol:raw.tremor_protocol||null
 };
 if(!s.rn||s.gyro_dps===null&&s.dyn_accel===null&&s.tremor_mean_accel_g===null)throw Error("Payload tidak lengkap.");
 return s;
}
function simulate(){
 const i=Number(byId("simMode").value), p=Date.now()/2000;
 const s={rn:"sim-"+Date.now(),timestamp:new Date().toLocaleTimeString("id-ID"),roll:-170+Math.sin(p)*i*4,pitch:-80+Math.cos(p)*i*3,
 dyn_accel:simAcc[i]*(1+0.08*Math.sin(p)),gyro_dps:simMeans[i]*(1+0.05*Math.cos(p)),piezo_pct:i*15,piezo_mv:i*495,
 tremor_mean_accel_g:simT[i],tremor_protocol:PROTOCOL};
 render(s,true);status("SIMULASI — bukan sensor asli");
}
async function tick(){
 if(simulated){simulate();return;}
 if(!accessCode||busy)return;
 const gen=generation;
 busy=true;const requestController=new AbortController();controller=requestController;const signal=requestController.signal; const timeout=setTimeout(()=>requestController.abort(),10500);
 try{
   const r=await fetch(endpoint(),{cache:"no-store",headers:{"X-Demo-Token":accessCode},signal});
   if(!r.ok)throw Error(r.status===401?"Kode akses demo salah.":("Server HTTP "+r.status));
   const sample=sampleFrom(await r.json());
   if(gen!==generation)return;
   let append=false;
   if(lastRn!==null && sample.rn!==lastRn){seenNew=true;lastNewAt=Date.now();append=true;}
   if(lastRn===null)lastNewAt=Date.now();
   lastRn=sample.rn;
   const fresh=seenNew&&Date.now()-lastNewAt<STALE_MS;
   if(!fresh && seenNew){
     chartData=[];updateCharts();seenNew=false;
   }
   render(sample,append,fresh);
   status(fresh?"Antares — data baru diterima":"Antares API aktif — menunggu data baru");
 }catch(err){
   if(gen!==generation)return;
   chartData=[];seenNew=false;lastRn=null;updateCharts();clearIndicator("Koneksi terputus; nilai layar adalah data terakhir.");
   status("Belum live — "+(err.name==="AbortError"?"timeout":err.message));
 }finally{clearTimeout(timeout);if(gen===generation){busy=false;controller=null;}}
}
function csvCell(x){let v=String(x??"");if(typeof x==="string"&&/^[=+@\-\t\r]/.test(v))v="'"+v;return '"'+v.replaceAll('"','""')+'"';}
function exportCsv(){
 if(!records.length){status("Belum ada sampel baru untuk diekspor");return;}
 const fields=["source","timestamp","rn","roll","pitch","dyn_accel","gyro_dps","piezo_pct","piezo_mv","tremor_mean_accel_g","tremor_protocol","method","category","detail"];
 const csv=[fields.join(","),...records.map(s=>fields.map(k=>csvCell(s[k])).join(","))].join("\n");
 const href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
 const a=document.createElement("a");a.href=href;a.download="smart_tremor_"+(simulated?"SIMULASI":"LIVE")+"_"+Date.now()+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
function changeSession(){
 if(records.length&&!confirm("Ganti sesi akan menghapus catatan di layar. Unduh CSV dulu bila diperlukan. Lanjutkan?"))return false;
 reset();return true;
}
document.addEventListener("DOMContentLoaded",()=>{
 initCharts();updateNote();
 byId("connectBtn").onclick=()=>{if(!changeSession())return;accessCode=byId("accessCode").value.trim();byId("accessCode").value="";status(accessCode?"Menghubungkan...":"Masukkan kode akses demo");tick();};
 byId("toggleSimBtn").onclick=()=>{if(!changeSession())return;simulated=!simulated;byId("simControls").hidden=!simulated;byId("connectionControls").hidden=simulated;byId("toggleSimBtn").textContent=simulated?"Pakai Antares Live":"Ganti ke Simulasi";status(simulated?"SIMULASI":"Belum terhubung");tick();};
 byId("exportCsvBtn").onclick=exportCsv;
 let oldMethod=byId("method").value, oldSimMode=byId("simMode").value;
 byId("method").onchange=()=>{if(!changeSession()){byId("method").value=oldMethod;return;}oldMethod=byId("method").value;updateNote();tick();};
 byId("simMode").onchange=()=>{if(!changeSession()){byId("simMode").value=oldSimMode;return;}oldSimMode=byId("simMode").value;tick();};
 timer=setInterval(tick,INTERVAL);
});
}
