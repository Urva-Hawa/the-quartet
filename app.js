"use strict";
// Firmware MQTT terbaru: gyro_peak_x_dps + mode + flag validitas.
// Threshold di sini hanya cross-check konsistensi. Kategori asli berasal dari ESP32.
const LIMITS = [10,100,200];
const LABELS = ["normal","ringan","sedang","berat"];
const COLORS = ["#386A5F","#866500","#A55322","#AA3452"];
const MAX_POINTS = 25, INTERVAL_MS = 1000, STALE_MS = 35000;
const QUALITY_MESSAGES = {
  ok:"Window valid", sample_invalid:"Sampel/timing tidak valid",
  gyro_saturation:"Sensor gyro saturasi", nonperiodic:"Gerakan tidak memenuhi syarat periodik"
};
const PIEZO_MESSAGES = {
  ok:"Kalibrasi valid", relative_floor:"Valid relatif • sebagian sampel di floor",
  floor_only:"Semua sampel di floor; cek sambungan/respons",
  uncalibrated:"Belum dikalibrasi", upper_rail:"ADC dekat rail atas",
  invalid_reference:"Referensi kalibrasi tidak valid", sample_invalid:"Sampel tidak valid"
};
const FREQ_MESSAGES = {
  ok:"Puncak spektral valid 3,5–12 Hz", below_detection:"Puncak gyro X < 1 °/s",
  outside_band:"Puncak di luar rentang 3,5–12 Hz", nonperiodic:"Energi puncak belum memenuhi 40%",
  no_spectrum:"Tidak ada spektrum terukur", sample_invalid:"Sampel tidak valid",
  gyro_saturation:"Gyro saturasi"
};
function num(v){
  return typeof v==="number" && Number.isFinite(v) ? v:null;
}
function nonnegative(v){const n=num(v);return n!==null&&n>=0?n:null;}
function bool(v){return typeof v==="boolean"?v:null;}
function int(v){const n=nonnegative(v);return n!==null&&Number.isInteger(n)?n:null;}
function allowed(v,list){return typeof v==="string"&&list.includes(v)?v:null;}
function expectedLabel(peak){
  if(nonnegative(peak)===null)return null;
  return LABELS[peak<LIMITS[0]?0:peak<LIMITS[1]?1:peak<LIMITS[2]?2:3];
}
function sampleFrom(raw){
  if(!raw||typeof raw.rn!=="string"||!raw.rn)throw Error("ID data Antares tidak tersedia.");
  const s={rn:raw.rn,timestamp:typeof raw.timestamp==="string"?raw.timestamp:"Waktu tidak tersedia"};
  for(const k of ["roll","pitch"])s[k]=num(raw[k]);
  for(const k of ["dyn_accel","gyro_dps","gyro_peak_x_dps","frequency_hz","piezo_pct","piezo_mv","piezo_rms_adc","spectral_share","frequency_candidate_hz","piezo_zero_rms_adc","piezo_pct_reference_adc"])s[k]=nonnegative(raw[k]);
  for(const k of ["sample_valid","frequency_valid","classification_valid","gyro_clipped","piezo_calibrated","piezo_valid"])s[k]=bool(raw[k]);
  for(const k of ["boot_id","session_id","window_index","window_seconds","sampling_rate","sample_count","missed_samples","imu_failures","max_lag_us","raw_log_lost","piezo_rail_low","piezo_rail_high","summary_seq","summary_age_ms"])s[k]=int(raw[k]);
  s.piezo_quality=allowed(raw.piezo_quality,Object.keys(PIEZO_MESSAGES));
  s.frequency_reason=allowed(raw.frequency_reason,Object.keys(FREQ_MESSAGES));
  s.frequency_method=allowed(raw.frequency_method,["luft40_gyroX_v4"]);
  s.piezo_profile=allowed(raw.piezo_profile,["SEN0100_RELATIVE"]);
  if(s.frequency_candidate_hz===null||s.frequency_candidate_hz<0.5||s.frequency_candidate_hz>20)s.frequency_candidate_hz=null;
  s.mode=allowed(raw.mode,[...LABELS,"invalid"]);
  s.quality=allowed(raw.quality,Object.keys(QUALITY_MESSAGES));
  s.subjek=allowed(raw.subjek,["LIVE","S01","S02","S03","S04"]);
  s.kondisi_uji=allowed(raw.kondisi_uji,["live",...LABELS]);
  if(s.frequency_method!=="luft40_gyroX_v4"||s.frequency_valid!==true||
     s.frequency_reason!=="ok"||s.frequency_hz===null||s.frequency_hz<3.5||s.frequency_hz>12||
     s.spectral_share===null||s.spectral_share<0.40||s.spectral_share>1.00001)s.frequency_hz=null;
  // Missing piezo flags from older records never mean a successful measurement.
  if(!piezoUsable(s))s.piezo_pct=null;
  return s;
}
function piezoUsable(s){
  return s.sample_valid===true && s.sample_count===1000 && s.missed_samples===0 &&
    s.imu_failures===0 && s.max_lag_us!==null && s.max_lag_us<=4000 &&
    s.window_seconds===10 && s.sampling_rate===100 && s.piezo_calibrated===true &&
    s.piezo_valid===true && ["ok","relative_floor"].includes(s.piezo_quality) &&
    s.piezo_rail_low!==null && s.piezo_rail_low<1000 && s.piezo_rail_high===0 &&
    s.piezo_pct!==null && s.piezo_pct>=0 && s.piezo_pct<=100 &&
    s.piezo_zero_rms_adc!==null && s.piezo_pct_reference_adc!==null &&
    s.piezo_pct_reference_adc<=4095 &&
    s.piezo_pct_reference_adc-s.piezo_zero_rms_adc>=Math.max(5,s.piezo_zero_rms_adc*.2);
}
function piezoStatus(s){
  if(s.piezo_calibrated===false)return "Belum dikalibrasi";
  if(s.piezo_quality==="floor_only"||s.piezo_rail_low===1000)return "Semua sampel di floor; cek respons sensor";
  if(piezoUsable(s))return PIEZO_MESSAGES[s.piezo_quality];
  return s.piezo_quality && !["ok","relative_floor"].includes(s.piezo_quality)
    ? PIEZO_MESSAGES[s.piezo_quality] : "Indeks tidak valid / format lama";
}
function frequencyStatus(s){
  if(s.frequency_method!=="luft40_gyroX_v4")return "Firmware lama / metode belum V4; upload firmware baru";
  let reason=FREQ_MESSAGES[s.frequency_reason]||"Frekuensi belum terdeteksi";
  if(s.frequency_candidate_hz!==null&&s.spectral_share!==null&&s.frequency_reason!=="outside_band")
    reason+=" • Rasio daya "+(100*s.spectral_share).toFixed(1)+"%";
  return reason;
}
function frequencyDisplay(s){
  const valid=graphValue(s,"frequency_hz"),candidate=graphValue(s,"frequency_candidate_hz");
  if(valid!==null)return {value:valid,label:"Frekuensi dominan • Valid",color:"#386A5F"};
  if(candidate!==null)return {value:candidate,label:"Kandidat frekuensi • Belum valid",color:"#866500"};
  return {value:null,label:"Frekuensi dominan • Belum terdeteksi",color:"#52589C"};
}
function checkSample(s){
  if(s.frequency_method!=="luft40_gyroX_v4")return {valid:false,reason:"Upload firmware V4; data metode lama tidak dibandingkan",quality:"Metode lama"};
  if(s.window_seconds!==10||s.sampling_rate!==100||
      s.sample_valid===null||s.classification_valid===null||s.gyro_clipped===null||
      s.frequency_valid===null||s.mode===null||s.quality===null)
    return {valid:false,reason:"Format firmware lama/tidak lengkap",quality:"Format tidak sesuai"};
  if(s.sample_valid!==true||s.sample_count!==1000||s.missed_samples!==0||
      s.imu_failures!==0||s.max_lag_us===null||s.max_lag_us>4000)
    return {valid:false,reason:"Jendela sampel tidak utuh atau timing melewati kriteria",quality:"Sampel tidak valid"};
  if(s.gyro_clipped!==false)
    return {valid:false,reason:"Gyroscope mencapai saturasi",quality:"Gyro saturasi"};
  if(s.gyro_peak_x_dps===null)
    return {valid:false,reason:"Nilai puncak gyro X tidak tersedia",quality:"Data tidak lengkap"};
  if(s.classification_valid!==true||s.quality!=="ok"||s.mode==="invalid")
    return {valid:false,reason:QUALITY_MESSAGES[s.quality]||"Klasifikasi ditolak firmware",quality:"Tidak dinilai"};
  // Sesuai firmware: puncak >= 10 harus memenuhi tes frekuensi dan periodisitas.
  if(s.gyro_peak_x_dps>=10&&(s.frequency_valid!==true||s.frequency_hz===null||
      s.spectral_share===null||s.spectral_share<0.40||s.spectral_share>1.00001))
    return {valid:false,reason:"Gerak tidak memenuhi gate spektral 3,5–12 Hz",quality:"Nonperiodik"};
  if(s.frequency_valid===true && s.frequency_hz===null)
    return {valid:false,reason:"Flag frekuensi tidak konsisten",quality:"Data tidak konsisten"};
  if(s.mode!==expectedLabel(s.gyro_peak_x_dps))
    return {valid:false,reason:"Mode firmware tidak konsisten dengan puncak gyro X",quality:"Data tidak konsisten"};
  return {valid:true,category:s.mode,reason:"Adaptasi ambang De Fazio • hasil ESP32",quality:"Valid"};
}
function graphValue(s,k){
  if(s.sample_valid!==true||s.sample_count!==1000||s.missed_samples!==0||
     s.imu_failures!==0||s.max_lag_us===null||s.max_lag_us>4000||
     s.window_seconds!==10||s.sampling_rate!==100)return null;
  if(["gyro_peak_x_dps","gyro_dps","frequency_hz","frequency_candidate_hz","roll","pitch"].includes(k)&&s.gyro_clipped!==false)return null;
  if(k==="frequency_hz"&&(s.frequency_valid!==true||s.frequency_method!=="luft40_gyroX_v4"))return null;
  if(k==="frequency_candidate_hz"&&(s.frequency_method!=="luft40_gyroX_v4"||s.frequency_hz!==null||
     !["outside_band","nonperiodic"].includes(s.frequency_reason)))return null;
  if(k==="piezo_pct"&&!piezoUsable(s))return null;
  return s[k]??null;
}
if(typeof module!=="undefined")module.exports={sampleFrom,checkSample,expectedLabel,graphValue,piezoUsable,piezoStatus,frequencyStatus,frequencyDisplay};
if(typeof document!=="undefined"){
const $=id=>document.getElementById(id);
const text=(id,value)=>{$(id).textContent=value;};
function fmt(v,d,u){return v===null||v===undefined?"—":v.toFixed(d)+(u?" "+u:"");}
function status(v){text("statusBadge",v);}
let simulated=false,accessCode="",generation=0,busy=false,controller=null;
let lastRn=null,lastNewAt=0,seen=new Set(),receivedNew=false,chartKey=null;
let chartData=[],records=[],charts=[],lastSample=null,simIndex=0,simNextAt=0;
let latestPreviewKey=null,lastPreviewAt=0;
function clearPreview(message){
  for(const id of ["liveDyn","liveGyro","livePiezo","liveAngle"])text(id,"—");
  text("liveStatus",message);
}
function showPreview(p){
  if(!p)return;
  const key=p.boot_id+"/"+p.preview_seq;
  if(key===latestPreviewKey)return;
  if(latestPreviewKey===null){latestPreviewKey=key;clearPreview("Paket tersimpan; menunggu preview berikutnya");return;}
  latestPreviewKey=key;lastPreviewAt=Date.now();
  const v=k=>num(p[k]);
  text("liveDyn",p.sample_valid?fmt(v("dyn_accel"),2,"m/s²"):"—");
  text("liveGyro",p.gyro_valid?fmt(v("gyro_dps"),1,"°/s"):"—");
  text("livePiezo",p.piezo_valid?fmt(v("piezo_pct"),1,"%"):"Belum valid");
  text("liveAngle",p.gyro_valid?fmt(v("roll"),1,"°")+" / "+fmt(v("pitch"),1,"°"):"—");
  text("liveStatus",p.subjek+" / "+p.kondisi_uji+" • "+p.sample_count+"/200 sampel • "+(p.sample_valid?"preview baru":"sampel tidak valid"));
}
function summaryKey(s){return s.summary_seq===null?s.rn:s.boot_id+"/"+s.summary_seq;}

const metadataKey=s=>[s.boot_id,s.session_id,s.subjek,s.kondisi_uji].join("/");
function endpoint(){
  if(location.hostname.endsWith(".github.io")){
    const configured=String(window.ONLINE_BACKEND||"").trim();
    if(!configured)throw Error("Isi ONLINE_BACKEND di config.js setelah Cloudflare deploy.");
    const u=new URL(configured);
    if(u.protocol!=="https:")throw Error("Backend harus menggunakan HTTPS.");
    return u.origin+"/antares";
  }
  return new URL("./antares",location.href).href;
}
function initCharts(){
  if(typeof Chart==="undefined"){status("Chart.js tidak tersedia; angka dan CSV tetap berfungsi");return;}
  const ds=(label,color,yAxisID="y")=>({label,data:[],borderColor:color,yAxisID,tension:0.12,pointRadius:3,spanGaps:false});
  const common={responsive:true,maintainAspectRatio:false,animation:false};
  charts=[
    {keys:["gyro_peak_x_dps"],chart:new Chart($("peakChart"),{type:"line",data:{labels:[],datasets:[ds("Gyro X peak (°/s)","#52589C")]},options:{...common,scales:{y:{beginAtZero:true}}}})},
    {keys:["frequency_hz","frequency_candidate_hz"],chart:new Chart($("frequencyChart"),{type:"line",data:{labels:[],datasets:[ds("Valid (Hz)","#4A8F8C"),{...ds("Kandidat belum valid (Hz)","#B68124"),showLine:false,pointStyle:"triangle",pointRadius:4}]},options:{...common,scales:{y:{min:0,max:20,ticks:{stepSize:2}}}}})},
    {keys:["dyn_accel","gyro_dps","piezo_pct"],chart:new Chart($("tremorChart"),{type:"line",data:{labels:[],datasets:[ds("Getaran (m/s²)","#52589C","acc"),ds("Gyro rata-rata (°/s)","#838BCC","gyro"),ds("Piezo (%)","#D46A9E","piezo")]},options:{...common,scales:{acc:{position:"left",beginAtZero:true,title:{display:true,text:"m/s²"}},gyro:{position:"right",beginAtZero:true,title:{display:true,text:"°/s"},grid:{drawOnChartArea:false}},piezo:{position:"right",min:0,max:100,title:{display:true,text:"%"},grid:{drawOnChartArea:false}}}}})},
    {keys:["roll","pitch"],chart:new Chart($("angleChart"),{type:"line",data:{labels:[],datasets:[ds("Roll (°)","#4A8F8C"),ds("Pitch (°)","#B8AEE3")]},options:common})}
  ];
}
function updateCharts(){
  for(const {keys,chart} of charts){
    chart.data.labels=chartData.map(s=>s.window_index===null?s.timestamp:"#"+s.window_index);
    keys.forEach((k,i)=>chart.data.datasets[i].data=chartData.map(s=>graphValue(s,k)));
    chart.update("none");
  }
}
function clearIndicator(reason){
  text("modeVal","—");$("modeVal").style.color="#6B71A8";text("modeDetail",reason);
}
function reset(){
  generation++;
  if(controller){controller.abort();controller=null;}
  busy=false;lastRn=null;lastNewAt=0;seen=new Set();receivedNew=false;chartKey=null;
  chartData=[];records=[];lastSample=null;simIndex=0;simNextAt=0;
  latestPreviewKey=null;lastPreviewAt=0;clearPreview("Menunggu preview baru");
  ["peakVal","freqVal","qualityVal","subjectVal","conditionVal","windowVal","sampleVal",
    "dynAccelVal","gyroDpsVal","piezoPctVal","piezoMvVal","rollVal","pitchVal"].forEach(id=>text(id,"—"));
  text("piezoDetail","Menunggu status kalibrasi");
  text("freqLabel","Frekuensi dominan");$("freqVal").style.color="#52589C";text("freqDetail","Rentang analisis 3,5–12 Hz");text("qualityDetail","Target 100 Hz / 10 detik");
  text("lastUpdate","Data terakhir: —");clearIndicator("Belum ada data");updateCharts();
}
function render(s,append,showClassification){
  const result=checkSample(s);
  const val=k=>graphValue(s,k);
  text("peakVal",fmt(val("gyro_peak_x_dps"),1,"°/s"));
  const f=frequencyDisplay(s);text("freqLabel",f.label);text("freqVal",fmt(f.value,1,"Hz"));$("freqVal").style.color=f.color;
  text("freqDetail",frequencyStatus(s));
  text("dynAccelVal",fmt(val("dyn_accel"),2,"m/s²"));
  text("gyroDpsVal",fmt(val("gyro_dps"),1,"°/s"));
  text("piezoPctVal",val("piezo_pct")===null?"Belum valid":fmt(val("piezo_pct"),1,"%"));
  text("piezoMvVal",fmt(val("piezo_mv"),0,"mV")+" (rata-rata ADC • bukan amplitudo fisik)");
  text("piezoDetail",piezoStatus(s)+" • floor "+(s.piezo_rail_low??"—")+"/"+(s.sample_count??"—")+" • RMS "+fmt(s.piezo_rms_adc,2,"ADC"));
  text("rollVal",fmt(val("roll"),1,"°"));text("pitchVal",fmt(val("pitch"),1,"°"));
  text("subjectVal",s.subjek??"—");
  text("conditionVal",s.kondisi_uji??"—");
  text("windowVal",s.session_id===null||s.window_index===null?"—":s.session_id+" / #"+s.window_index);
  text("sampleVal",s.sample_count===null?"—":s.sample_count+"/1000");
  text("qualityVal",result.quality);
  text("qualityDetail","Hilang: "+(s.missed_samples??"—")+" · Gagal IMU: "+(s.imu_failures??"—")+" · Lag: "+(s.max_lag_us??"—")+" µs");
  text("lastUpdate",(simulated?"SIMULASI: ":"Waktu paket di Antares: ")+s.timestamp);
  if(!showClassification)clearIndicator("Data tersimpan/terakhir; tunggu window baru.");
  else if(!result.valid){
    text("modeVal","Tidak dinilai");$("modeVal").style.color="#866500";text("modeDetail",result.reason);
  }else{
    const i=LABELS.indexOf(result.category);
    text("modeVal",result.category.toUpperCase());$("modeVal").style.color=COLORS[i];
    text("modeDetail",result.reason+(simulated?" (SIMULASI)":""));
  }
  if(append){
    const key=metadataKey(s);
    if(chartKey!==key){chartData=[];chartKey=key;}
    chartData.push(s);if(chartData.length>MAX_POINTS)chartData.shift();
    records.push({...s,source:simulated?"SIMULASI":"ANTARES",
      displayed_category:result.valid?result.category:"tidak_dinilai",dashboard_reason:result.reason,
      method:"adaptasi_De_Fazio_gyro_X_peak; Luft40_v4"});
  }
  lastSample=s;updateCharts();
}
function simulate(){
  if(Date.now()<simNextAt)return;
  simNextAt=Date.now()+10000;simIndex++;
  const i=Number($("simMode").value),peak=[5,60,145,245,70,120][i];
  const invalid=i===4,nonperiodic=i===5,frequencyValid=i>0&&i<4;
  const raw={
    rn:"sim-"+simIndex,timestamp:new Date().toLocaleString("id-ID"),subjek:"S01",
    kondisi_uji:i<4?LABELS[i]:"ringan",boot_id:0,session_id:1,window_index:simIndex,
    sampling_rate:100,window_seconds:10,sample_count:invalid?990:1000,missed_samples:invalid?10:0,
    imu_failures:0,max_lag_us:invalid?4500:800,raw_log_lost:0,piezo_rail_low:0,piezo_rail_high:0,
    sample_valid:!invalid,classification_valid:!invalid&&!nonperiodic,gyro_clipped:false,frequency_valid:frequencyValid,
    mode:i<4?LABELS[i]:"invalid",quality:invalid?"sample_invalid":nonperiodic?"nonperiodic":"ok",
    gyro_peak_x_dps:peak,gyro_dps:peak*0.55,dyn_accel:[.18,.60,1.3,2,.7,1.2][i],
    frequency_method:"luft40_gyroX_v4",frequency_hz:frequencyValid?5+i:null,spectral_share:frequencyValid?.8:null,
    frequency_candidate_hz:frequencyValid?5+i:nonperiodic?1.5:0,
    frequency_reason:frequencyValid?"ok":invalid?"sample_invalid":nonperiodic?"outside_band":"below_detection",
    piezo_pct:[2,15,30,60,20,20][i],piezo_mv:350,piezo_rms_adc:150,
    piezo_calibrated:!invalid,piezo_valid:!invalid,piezo_quality:invalid?"uncalibrated":"ok",
    piezo_profile:"SEN0100_RELATIVE",piezo_zero_rms_adc:5,piezo_pct_reference_adc:200,
    roll:-10+Math.sin(simIndex/3)*i,pitch:20+Math.cos(simIndex/4)*i
  };
  render(sampleFrom(raw),true,true);status("SIMULASI — angka buatan, bukan sensor");
}
async function tick(){
  if(simulated){simulate();return;}
  if(lastPreviewAt&&Date.now()-lastPreviewAt>7000){clearPreview("Preview tidak diperbarui; tunggu data");lastPreviewAt=0;}
  if(!accessCode||busy)return;
  // Do not keep an old classification on screen if the server stops responding.
  if(receivedNew&&Date.now()-lastNewAt>=STALE_MS){
    receivedNew=false;clearIndicator("Belum ada window Antares baru >35 detik.");
    status("Menunggu data baru");
  }
  const gen=generation;busy=true;
  const requestController=new AbortController();controller=requestController;
  const timeout=setTimeout(()=>requestController.abort(),10500);
  try{
    const r=await fetch(endpoint(),{cache:"no-store",headers:{"X-Demo-Token":accessCode},signal:requestController.signal});
    if(!r.ok)throw Error(r.status===401?"Kode akses demo salah":r.status===503?"Server belum dikonfigurasi":"Server HTTP "+r.status);
    const packet=await r.json();
    if(gen!==generation)return;
    if(packet.preview)showPreview(packet.preview);
    if(packet.record_type==="preview"&&packet.summary_seq==null){
      clearIndicator("Preview saja; menunggu ringkasan 10 detik");
      status("Antares — preview live; tunggu ringkasan");
      return;
    }
    const s=sampleFrom(packet),key=summaryKey(s);
    let append=false;
    if(lastRn===null){lastRn=key;seen.add(key);}
    else if(key!==lastRn&&!seen.has(key)){
      append=true;seen.add(key);lastRn=key;receivedNew=true;lastNewAt=Date.now();
    }
    // Ringkasan yang diulang di preview tidak diperbarui sebagai window baru.
    const ageOK=s.summary_age_ms===null||s.summary_age_ms<=15000;
    const fresh=receivedNew&&key===lastRn&&Date.now()-lastNewAt<STALE_MS&&ageOK;
    if(append||!lastSample||key!==summaryKey(lastSample)){
      if(!ageOK)receivedNew=false;
      render(s,append,fresh);
    }else if(!fresh)clearIndicator("Ringkasan lama/tersimpan; tunggu window baru");
    status(fresh?"Antares — ringkasan 10 detik diterima":packet.preview?"Antares — preview live; tunggu ringkasan baru":"Antares API aktif — menunggu window baru");
  }catch(err){
    if(gen!==generation)return;
    receivedNew=false;clearPreview("Koneksi terganggu; menunggu preview baru");
    clearIndicator("Koneksi terputus; nilai layar adalah data terakhir.");
    status("Belum live — "+(err.name==="AbortError"?"timeout":err.message));
  }finally{clearTimeout(timeout);if(gen===generation){busy=false;controller=null;}}
}
function csvCell(x){
  let v=String(x??"");if(typeof x==="string"&&/^[=+@\-\t\r]/.test(v))v="'"+v;
  return '"'+v.replaceAll('"','""')+'"';
}
function exportCsv(){
  if(!records.length){status("Belum ada window baru untuk diekspor");return;}
  const fields=["source","timestamp","rn","summary_seq","summary_age_ms","boot_id","session_id","subjek","kondisi_uji","window_index","window_seconds","sampling_rate","sample_count","missed_samples","imu_failures","max_lag_us","raw_log_lost",
    "dyn_accel","gyro_dps","gyro_peak_x_dps","frequency_hz","frequency_candidate_hz","frequency_reason","frequency_method","spectral_share","piezo_pct","piezo_mv","piezo_rms_adc","piezo_rail_low","piezo_rail_high","piezo_calibrated","piezo_valid","piezo_quality","piezo_zero_rms_adc","piezo_pct_reference_adc","piezo_profile","roll","pitch","sample_valid","frequency_valid","classification_valid","gyro_clipped","quality","mode","displayed_category","dashboard_reason","method"];
  const csv=[fields.join(","),...records.map(s=>fields.map(k=>csvCell(s[k])).join(","))].join("\n");
  const href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=href;a.download="smart_tremor_"+(simulated?"SIMULASI":"LIVE")+"_"+Date.now()+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
function changeSession(){
  if(records.length&&!confirm("Ganti sesi akan menghapus catatan layar. Unduh CSV dulu jika perlu. Lanjutkan?"))return false;
  reset();return true;
}
document.addEventListener("DOMContentLoaded",()=>{
  initCharts();
  $("connectBtn").onclick=()=>{
    if(!changeSession())return;accessCode=$("accessCode").value.trim();$("accessCode").value="";
    if(accessCode&&!/^[A-Za-z0-9]+$/.test(accessCode)){accessCode="";status("Kode demo harus huruf dan angka ASCII.");return;}
    status(accessCode?"Menghubungkan...":"Masukkan kode akses demo");tick();
  };
  $("toggleSimBtn").onclick=()=>{
    if(!changeSession())return;simulated=!simulated;
    $("simControls").hidden=!simulated;$("connectionControls").hidden=simulated;
    $("toggleSimBtn").textContent=simulated?"Pakai Antares Live":"Ganti ke Simulasi";
    status(simulated?"SIMULASI":"Belum terhubung");tick();
  };
  $("exportCsvBtn").onclick=exportCsv;
  let oldSimMode=$("simMode").value;
  $("simMode").onchange=()=>{
    if(!changeSession()){$("simMode").value=oldSimMode;return;}
    oldSimMode=$("simMode").value;tick();
  };
  setInterval(tick,INTERVAL_MS);
});
}
