
class DeyePowerFlowCard extends HTMLElement {
  setConfig(config) { this.config = config; if (!this.shadowRoot) this.attachShadow({mode:'open'}); this.render(); }
  set hass(hass) { this._hass = hass; this.render(); }
  getCardSize() { return 7; }
  render() {
    if (!this.config || !this._hass) return;
    const e=this.config.entities||{}, h=this._hass;
    const state=k=>h.states[e[k]]?.state;
    const n=k=>{const s=state(k); return s!=null && s!=='' && Number.isFinite(Number(s))?Number(s):null;};
    const fmt=(v,d=0)=>v==null?'—':v.toLocaleString('fr-FR',{maximumFractionDigits:d,minimumFractionDigits:d});
    const w=v=>v==null?'—':fmt(Math.abs(v))+' W';
    const kwh=k=>n(k)==null?'—':fmt(n(k),1)+' kWh';
    const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const alarm=state('alarm'), fault=state('fault'), status=state('status');
    const bad=alarm==='W04'||status==='alarm'||(alarm!=null&&!['OK','0','none'].includes(alarm));
    const meterBad=alarm==='W04'||n('ct')==null;
    const grid=n('grid'), port=n('grid_port'), load=n('load'), bat=n('battery_power'), ac=n('solar_ac'), soc=n('soc');
    const non=meterBad||grid==null||port==null?null:grid-port;
    const pv=['pv1','pv2','pv3'].map(n), showDC=this.config.show_dc===true||(this.config.show_dc!==false&&pv.some(v=>v>0));
    const dc=pv.every(v=>v!=null)?pv.reduce((a,b)=>a+b,0):null;
    const cap=this.config.battery_capacity_kwh??17.1008, min=n('shutdown_soc')??10;
    const remaining=soc==null?null:cap*Math.max(0,soc-min)/100;
    // Positive battery power = discharge; negative = charge.
    const validSoc=Number.isFinite(soc)&&soc>=0&&soc<=100;
    const validCap=Number.isFinite(Number(cap))&&Number(cap)>0;
    const charging=bat!=null&&bat< -5;
    const discharging=bat!=null&&bat>5;
    const target=charging?100:min;
    const energy=charging?Number(cap)*Math.max(0,100-soc)/100:remaining;
    const minutes=validSoc&&validCap&&(charging||discharging)&&energy!=null?Math.ceil(energy*60000/Math.abs(bat)):null;
    const duration=m=>{const d=Math.floor(m/1440), hr=Math.floor(m%1440/60), mn=m%60;return [d?`${d} j`:null,hr?`${hr} h`:null,`${mn} min`].filter(Boolean).join(' ');};
    const eta=minutes!=null&&Number.isFinite(minutes)?new Date(Date.now()+minutes*60000):null;
    const etaText=eta&&!Number.isNaN(eta.getTime())?new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:h.config?.time_zone||undefined}).format(eta):null;
    const batteryDuration=etaText?duration(minutes):'Autonomie non estimée';
    const batteryEta=etaText?`${charging?'Chargée':'Déchargée'} à ${fmt(target)} % le ${etaText}`:bat==null?'Puissance indisponible':!charging&&!discharging?'Batterie au repos':'Données insuffisantes';
    const mismatch=load!=null&&n('pc')!=null&&n('clim')!=null&&n('pc')+n('clim')>load+20;
    const C={solar:'#e5a900',grid:'#3298e8',battery:'#56b96b',load:'#16b9c9',neutral:'var(--primary-text-color)'};
    const txt=(x,y,s,cls='',color='currentColor')=>`<text x="${x}" y="${y}" class="${cls}" fill="${color}" text-anchor="middle">${esc(s)}</text>`;
    const panel=(x,y,width,height,color,key,body)=>`<g ${key&&e[key]?`data-entity="${esc(e[key])}" tabindex="0" role="button"`:''}><rect class="panel" x="${x}" y="${y}" width="${width}" height="${height}" rx="12" stroke="${color}"/>${body}</g>`;
    const flow=(path,value,color,reverse=false)=>`<path d="${path}" fill="none" stroke="${color}" stroke-width="2" opacity="${value==null?.25:.55}" ${value==null?'stroke-dasharray="5 5"':''}/>${value!=null&&Math.abs(value)>5?`<path d="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-dasharray="3 15" class="flow ${reverse?'reverse':''}" style="animation-duration:${Math.max(.35,2.4-Math.log10(Math.abs(value))*0.5)}s"/>`:''}`;
    const icon=(name,x,y,color)=>{const paths={solar:'M-24 -16 H24 L30 12 H-30 Z M-27 -2 H27 M-8 -16 L-10 12 M8 -16 L10 12 M0 12 V23 M-15 23 H15',grid:'M-10 -29 H10 L16 -19 H-16 Z M-17 -12 H17 L25 -2 H-25 Z M-9 -19 L-13 -2 L-23 29 H-15 L0 9 L15 29 H23 L13 -2 L9 -19 Z M-13 -2 L13 -2 M-10 4 L10 17 M10 4 L-10 17',house:'M-27 -3 L0 -25 L27 -3 M-20 -9 V24 H20 V-9 M-7 24 V7 H7 V24',inverter:'M-25 -29 H25 V29 H-25 Z M-17 -20 H17 V-8 H-17 Z M-13 12 Q-6 0 0 12 T13 12'};return `<g transform="translate(${x} ${y})" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="${paths[name]}"/></g>`;};
    const small=(x,y,key,label,color)=>panel(x,y,104,53,color,key,txt(x+52,y+18,label,'small')+txt(x+52,y+40,w(n(key)),'medium',color));
    const solarX=400;
    const solarPanel=panel(solarX-105,12,210,135,C.solar,'solar_ac',icon('solar',solarX,43,C.solar)+txt(solarX,83,'Solaire AC · GEN','label',C.solar)+txt(solarX,111,w(ac),'power',C.solar)+txt(solarX,132,'Aujourd’hui : '+kwh('solar_ac_day'),'small'));
    const dcPanel=showDC?panel(570,12,220,135,C.solar,'pv1',txt(680,35,'Solaire DC · MPPT','label',C.solar)+txt(680,64,w(dc),'power',C.solar)+txt(680,88,pv.map((v,i)=>`${i+1}: ${w(v)}`).join('  ·  '),'tiny')+txt(680,115,kwh('solar_dc_day')+' aujourd’hui','small')):'';
    const batteryFill=soc==null?0:Math.min(100,Math.max(0,soc));
    const svg=`<svg viewBox="0 0 800 635" xmlns="http://www.w3.org/2000/svg" aria-label="Flux énergétiques DEYE">
    ${flow(`M${solarX} 147 V165 H400 V190`,ac,C.solar,ac<0)}${showDC?flow('M680 147 V175 H430 V190',dc,C.solar):''}
    ${flow('M120 275 H310',port,C.grid,port<0)}${flow('M120 275 V360',non,C.grid,non<0)}${flow('M490 275 H680 V310',load,C.load,load<0)}${flow('M400 350 V415',bat,C.battery,bat>0)}
    ${solarPanel}${dcPanel}
    ${panel(10,12,220,135,C.grid,'grid',icon('grid',120,43,C.grid)+txt(120,83,'Réseau EDF','label',C.grid)+txt(120,109,w(grid),'power',C.grid)+txt(120,123,grid==null?'Indisponible':grid<0?'Injection':'Importation','tiny')+txt(120,138,'Achat '+kwh('grid_import')+' · Vente '+kwh('grid_export'),'tiny'))}
    ${flow('M120 147 V275',grid,C.grid,grid<0)}<circle cx="120" cy="275" r="4" fill="${C.grid}"/>
    ${txt(215,263,'GRID · '+(meterBad?'non fiable':w(port)),'small',C.grid)}
    ${panel(310,190,180,160,C.neutral,'status',icon('inverter',400,226,C.neutral)+txt(400,274,'DEYE 10 kW','label')+txt(400,295,'AC '+fmt(n('ac_temp'),1)+'° · DC '+fmt(n('dc_temp'),1)+'°','small')+txt(400,315,'Onduleur : '+(n('inverter')==null?'—':fmt(n('inverter'))+' W'),'small')+txt(400,335,bad?'⚠ '+(alarm||status):fault&&fault!=='OK'?'Défaut '+fault:status==='normal'?'● Normal':status||'État inconnu','small',bad||fault&&fault!=='OK'?'#f0a52b':'#56b96b'))}
    ${txt(585,265,'LOAD','small',C.load)}
    ${panel(570,310,220,145,C.load,'load',icon('house',680,345,C.load)+txt(680,386,'Maison secourue','label',C.load)+txt(680,414,w(load)+(mismatch?' *':''),'power',C.load)+txt(680,439,mismatch?'Sous-mesures > total':'Port LOAD','small',mismatch?'#f0a52b':C.load))}
    ${small(570,465,'pc','PC Bureau',C.load)}${small(686,465,'clim','Climatisation',C.load)}
    ${panel(10,360,220,95,C.grid,'grid_port',txt(120,385,'Maison non secourue','label',C.grid)+txt(120,415,w(non),'power',C.grid)+txt(120,439,meterBad?'Mesure GRID non fiable':'CT − port GRID','small',meterBad?'#f0a52b':C.grid))}
    ${small(10,465,'tesla','Tesla',C.grid)}${small(126,465,'it','NAS / IT',C.grid)}
    ${panel(270,415,260,205,C.battery,'soc',`<rect x="365" y="429" width="70" height="30" rx="4" fill="none" stroke="${C.battery}" stroke-width="2"/><rect x="435" y="438" width="5" height="12" fill="${C.battery}"/><rect x="369" y="433" width="${62*batteryFill/100}" height="22" rx="2" fill="${C.battery}"/>`+txt(400,484,fmt(soc)+' % | '+fmt(min)+' %','power',C.battery)+txt(400,505,(bat==null?'Indisponible':bat< -5?'En charge':bat>5?'En décharge':'Au repos')+' · '+w(bat),'small')+txt(400,524,fmt(n('battery_voltage'),1)+' V · '+fmt(n('battery_temp'),1)+' °C','small')+txt(400,542,fmt(remaining,2)+' kWh jusqu’à '+fmt(min)+' %','small')+txt(400,565,batteryDuration,'medium',C.battery)+txt(400,583,batteryEta,'small',C.battery)+txt(400,606,'↓ '+kwh('battery_charge')+' · ↑ '+kwh('battery_discharge'),'tiny'))}
    ${txt(120,544,'Compteurs EDF : DEYE','tiny')}${txt(680,544,'Total jour DEYE : '+kwh('load_day'),'tiny')}
    </svg>`;
    this.shadowRoot.innerHTML=`<style>:host{display:block}ha-card{padding:14px;overflow:hidden}h2{font-size:19px;text-align:center;margin:0 0 8px;font-weight:600}svg{width:100%;height:auto;display:block;color:var(--primary-text-color)}.panel{fill:var(--card-background-color,#202124);fill-opacity:.88;stroke-width:1.2}.label{font-size:15px;font-weight:600}.power{font-size:23px;font-weight:650}.medium{font-size:18px;font-weight:600}.small{font-size:12px}.tiny{font-size:10px}.flow{animation:move linear infinite}.reverse{animation-direction:reverse}@keyframes move{to{stroke-dashoffset:-36}}[data-entity]{cursor:pointer}[data-entity]:focus .panel,[data-entity]:hover .panel{stroke-width:2.5}.notice{font-size:12px;color:var(--secondary-text-color);margin:4px 8px}.warning{color:#e5a52b}@media(prefers-reduced-motion:reduce){.flow{animation:none}}</style><ha-card><h2>${esc(this.config.title||'Installation solaire DEYE')}</h2>${svg}${meterBad?'<div class="notice warning">⚠ Smart CT indisponible ou W04 : consommation non secourue masquée. Les échanges EDF restent mesurés par le Shelly.</div>':''}${mismatch?'<div class="notice warning">* Les sous-compteurs LOAD dépassent le total DEYE : vérifier le périmètre et la synchronisation des mesures.</div>':''}<div class="notice">Énergie et autonomie batterie estimées à puissance constante, hors pertes. Compteurs journaliers EDF et LOAD issus du DEYE.</div></ha-card>`;
    this.shadowRoot.querySelectorAll('[data-entity]').forEach(el=>{const open=()=>this.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:el.dataset.entity},bubbles:true,composed:true}));el.onclick=open;el.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();open();}};});
  }
}
if(!customElements.get('deye-power-flow-card'))customElements.define('deye-power-flow-card',DeyePowerFlowCard);
window.customCards=window.customCards||[];window.customCards.push({type:'deye-power-flow-card',name:'DEYE Power Flow Card',description:'Flux énergétiques GRID, LOAD, GEN et batterie'});

