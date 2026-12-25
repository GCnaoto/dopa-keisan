// <summary>戦闘の描画と演出の進行。正誤や得点の管理はゲーム側に任せる。</summary>
const Battle = (() => {
  const field = document.querySelector('#field');
  const ctx = field.getContext('2d');
  const scene = document.querySelector('#scene');
  const hit = document.querySelector('#hit');
  const special = document.querySelector('#super');
  const banner = document.querySelector('#move');
  const moves = {
    slash:{name:'はやぶさぎり',color:'#83eaff',delay:245},
    fire:{name:'ほのおだま',color:'#ff9955',delay:365},
    ice:{name:'こおりのやり',color:'#8effff',delay:335},
    wind:{name:'たつまき',color:'#89ffb6',delay:380},
    thunder:{name:'いなずまぎり',color:'#ffe14f',delay:870}
  };
  const TAU = Math.PI*2;
  let w,h,unit,heroX,foes=[],animation=null,calm=false,zone=0,previous=0,level=0;
  const auras=['','#32edff','#ffd322','#f547ff'];
  const motes = Array.from({length:48},()=>[Math.random(),Math.random(),Math.random()]);

  /** <summary>CSS表示サイズと端末の画素密度を合わせる。</summary> */
  function resize() {
    w=field.clientWidth;
    h=field.clientHeight;
    const dpr=Math.min(2,devicePixelRatio || 1);
    field.width=Math.round(w*dpr);
    field.height=Math.round(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.imageSmoothingEnabled=false;
    unit=Math.min(w/270,h/100);
    heroX=w*.222;
    previous=0;
  }
  new ResizeObserver(resize).observe(field);
  resize();

  /** <summary>中心・下端を基準に反転や伸縮を加えて描画する。</summary> */
  function sprite(name,x,y,sx,sy=sx,angle=0) {
    const art=Art[name];
    ctx.save();
    ctx.translate(Math.round(x),Math.round(y));
    ctx.rotate(angle);
    ctx.scale(sx,sy);
    ctx.drawImage(art,-Math.floor(art.width/2),-art.height);
    ctx.restore();
  }

  /** <summary>足元の影を地面に落とす。</summary> */
  function shadow(x,y,r) {
    ctx.fillStyle='#19233364';
    ctx.beginPath();
    ctx.ellipse(x,y,r,r*.23,0,0,TAU);
    ctx.fill();
  }

  /** <summary>十字型の光を重ねる。</summary> */
  function spark(x,y,r,color) {
    ctx.fillStyle=color;
    ctx.fillRect(x-r,y-r*.16,r*2,r*.32);
    ctx.fillRect(x-r*.16,y-r,r*.32,r*2);
    ctx.fillRect(x-r*.44,y-r*.44,r*.88,r*.88);
  }

  /** <summary>草原の光と舞い上がる葉を描く。</summary> */
  function ambient(t) {
    motes.forEach(([a,b,c],i)=>{
      const x=((a+t*.041*(c+.6))%1)*w;
      const drift=(b+t*.054)%1;
      const y=(zone===2?drift:1-drift)*h+Math.sin(t*2+i)*5;
      if(i%3) spark(x,y,(.3+Math.sin(t*4+i)*.28)*unit*3,i%2?'#fffde3':'#fff48a');
      else {
        ctx.save();ctx.translate(x,y);ctx.rotate(t*2+i);
        ctx.fillStyle=zone===2?'white':zone===1?'#ffbd23':i%2?'#c1f947':'#65cd34';
        ctx.fillRect(0,0,unit*2.4,unit);ctx.fillRect(unit,-unit,unit*2,unit);
        ctx.restore();
      }
    });
  }

  /** <summary>走り込みと振り下ろしを別々に動かす。</summary> */
  function hero(t,dash,swing,energy) {
    const s=unit*1.14, x=heroX+w*.29*dash, ground=h*.862;
    const y=ground-s*(Math.sin(t*4)+1)*.62-h*.12*Math.sin(dash*Math.PI);
    shadow(x,ground,18*s);
    if(energy>0) {
      const light=ctx.createRadialGradient(x,y-22*s,0,x,y-22*s,44*s);
      light.addColorStop(0,'#fffde5');light.addColorStop(.54,'#ffd635cf');light.addColorStop(1,'#ff501100');
      ctx.fillStyle=light;ctx.fillRect(x-45*s,y-67*s,90*s,90*s);
      for(let i=0;i<24;i++) {
        const v=(t*2+i*.375)%1;
        spark(x+Math.sin(i*2.7)*(19+v*15)*s,y-60*v*s,s*2,'#fff994');
      }
    }
    // マフラー、体、剣の順に合成。剣先の光は呼吸に合わせて動く。
    sprite('scarf',x-18*s,y-10*s,s*(1+.06*Math.sin(t*6)),s,.095*Math.sin(t*7)-dash*.16);
    sprite('hero',x,y,s,s,dash*.1);
    ctx.save();
    ctx.translate(x+s*15,y-16*s);
    ctx.rotate(swing+Math.sin(t*3)*.045);
    if(level) {
      const aura=ctx.createRadialGradient(15*s,-12*s,0,15*s,-12*s,19*s);
      aura.addColorStop(0,auras[level]);aura.addColorStop(1,auras[level]+'00');
      ctx.fillStyle=aura;ctx.fillRect(-4*s,-31*s,38*s,38*s);
      sprite('blade'+level,12*s,6*s,s);
      for(let i=0;i<level*3;i++) {
        const k=(t*1.8+i*.31)%1;
        spark((k*25+Math.sin(i)*5)*s,-k*31*s,1.8*s*(1-k),auras[level]);
      }
    } else sprite('blade',10*s,6*s,s);
    spark(s*(level?27:22),-s*(level?26:20),(1+Math.cos(t*5))*s*1.45,'#ffffec');
    ctx.restore();
  }

  /** <summary>各問に計算結果と同じ数の敵を用意し、通常は先頭の数体だけを大きく見せる。</summary> */
  function setup(count,stage,boss) {
    zone=(stage-1)%3;
    scene.dataset.zone=zone;
    const layout=boss
      ? [[.755,.89,1.68,4],[.585,.85,.77,0],[.91,.85,.72,2],[.62,.43,.62,-1],[.884,.405,.59,-1]]
      : [[.754,.891,1.12,1],[.634,.84,.91,0],[.868,.834,.87,2],[.678,.502,.68,-1],[.842,.43,.62,-1]];
    if(count===2) {layout[0][0]=.8;layout[1][0]=.66}
    foes=Array.from({length:count},(_,i)=>{
      const extra=i>=layout.length;
      const [x,y,s,type]=extra
        ? [.54+Math.random()*.405,.28+Math.random()*.59,.22+Math.random()*.3,i%5]
        : layout[i];
      return {x,y,s,i,extra,boss:boss&&i===0,name:type<0?['bat','flame','ghost'][zone]:'slime'+((type+zone)%5),
        angle:Math.random()*TAU,speed:.25+Math.random()*.65};
    }).sort((a,b)=>Number(b.extra)-Number(a.extra)||a.y-b.y);
    previous=0;
  }

  /** <summary>飛行、跳ね、爆風による回転と飛散を合成する。</summary> */
  function monster(f,t,phase,move) {
    const flying=!f.name.startsWith('slime'), fly=Math.max(0,phase);
    const scale=f.extra ? Math.min(1,Math.max(0,1+phase*5)) : 1;
    if(!scale||fly>=.61) return;
    const base=unit*f.s, k=base*scale*(1-fly*1.58);
    let x=f.x*w, y=f.y*h;
    const wave=Math.sin(t*4+f.i*2);
    if(!f.extra && !fly) shadow(x,(flying?.756:f.y)*h,base*(flying?11:15));
    if(fly) {
      if(move==='wind') {
        // 竜巻の軸に引き寄せて、らせんを描きながら上へふき飛ばす。
        x+=(w*.74-x)*Math.min(1,fly*7)+Math.sin(f.angle+fly*20)*w*fly*.42;
        y-=fly*h*(1.05+f.speed);
      } else {
        x+=Math.cos(f.angle)*fly*w*f.speed;
        y+=(-1.25+Math.sin(f.angle))*fly*h+fly*fly*1.75*h;
        if(move==='ice') y-=fly*h*.65;
      }
    }
    const spin=fly*12*(f.i%2?1:-1);
    if(flying) {
      y+=wave*k*3;
      if(f.name==='bat') {
        const flap=Math.sin(t*14+f.i)*.45;
        sprite('wing',x-16*k,y-4*k,-k,k,-flap);
        sprite('wing',x+16*k,y-4*k,k,k,flap);
      }
      sprite(f.name,x,y,k,k,spin);
    } else {
      const bounce=Math.max(0,wave)**4;
      y-=bounce*2.4*k;
      const sy=k*(1+.05*wave);
      sprite(f.name,x,y,k*(1-.05*wave),sy,spin);
      if(f.boss) sprite('crown',x,y-21*sy,k,k,spin-.12);
    }
  }

  /** <summary>必殺技では放射状の集中線を加えて画面を暗転させる。</summary> */
  function focus(t,amount) {
    ctx.save();ctx.globalAlpha=amount;
    ctx.fillStyle='#101054b5';ctx.fillRect(0,0,w,h);
    ctx.translate(w*.5,h*.56);
    for(let i=0;i<74;i++){
      ctx.rotate(TAU/74);
      const near=(.37+.42*((t*2+i*.236)%1))*h;
      ctx.fillStyle=i%3?'#25eaff75':'#fffca599';
      ctx.beginPath();ctx.moveTo(near,0);ctx.lineTo(w,-6);ctx.lineTo(w,6);ctx.fill();
    }
    ctx.restore();
  }

  /** <summary>火球の尾を軌道に沿って残し、着弾点から火の輪と火の粉を広げる。</summary> */
  function fireball(phase) {
    if(phase<-.36||phase>.55) return;
    ctx.save();
    const travel=(phase+.36)/.36;
    // 尾から中心へ、ドットの粒を重ねて炎の濃淡を付ける。
    const colors=['#ed3022','#ff7d0a','#ffda25','#fff8a7'];
    for(let i=28;i>=0;i--) {
      const p=travel-i*.022;
      if(p<0||p>1) continue;
      const x=w*(.32+.43*p), y=h*(.55-.27*Math.sin(p*Math.PI)+.09*p);
      const r=unit*(14-i*.45)*Math.min(1,travel*4);
      for(let j=0;j<4;j++) {
        const d=r*(1-j*.22);
        const offset=Math.sin(i*3+phase*65)*unit*i*.21;
        ctx.fillStyle=colors[j];
        ctx.fillRect(x-d,y+offset-d*.68,d*2,d*1.36);
        ctx.fillRect(x-d*.68,y+offset-d,d*1.36,d*2);
      }
    }
    if(phase>=0) {
      const k=phase/.55;
      ctx.globalAlpha=1-k;
      const radius=unit*(9+Math.sqrt(k)*41);
      for(let i=0;i<48;i++) {
        const a=TAU*i/48, size=unit*(1-k)*(6+i%6);
        const x=w*.75+Math.cos(a)*radius, y=h*.64+Math.sin(a)*radius;
        ctx.fillStyle=colors[i%3];
        ctx.fillRect(x-size,y-size,size*2,size*2);
        spark(x,y,size,'#fff895');
      }
    }
    ctx.restore();
  }

  /** <summary>足元を光の筋が走り、扇状の氷柱が地面からせり上がる。</summary> */
  function iceLances(phase) {
    if(phase<-.32||phase>.54) return;
    ctx.save();
    ctx.globalAlpha=Math.min(1,(.54-phase)*4);
    const reach=Math.min(1,(phase+.32)*4.8);
    ctx.fillStyle='#61ddff';
    ctx.fillRect(.3*w,.85*h,.65*w*reach,4*unit);
    ctx.fillStyle='white';
    ctx.fillRect(.3*w,.85*h,.65*w*reach,unit);
    for(let i=-3;i<=3;i++) {
      const k=Math.min(1,Math.max(0,(phase+.10-i*.022)*6));
      if(!k) continue;
      const length=(66-Math.abs(i)*8)*unit*(1-(1-k)**3);
      ctx.save();
      ctx.translate((.75+i*.049)*w,h*.88);
      ctx.rotate(i*.16);
      const r=unit*8;
      // 深い青の側面と白い稜線で、結晶に奥行きを出す。
      for(const [color,x] of [['#3262ec',r],['#20c5ff',-r],['#eaffff',-r*.45]]) {
        ctx.beginPath();ctx.moveTo(0,-length);ctx.lineTo(x,-length*.62);
        ctx.lineTo(x*.64,0);ctx.lineTo(0,0);ctx.closePath();
        ctx.fillStyle=color;ctx.fill();
        ctx.lineWidth=unit;ctx.strokeStyle='#bbffff';ctx.stroke();
      }
      spark(0,-length,unit*5,'white');
      ctx.restore();
    }
    ctx.restore();
  }

  /** <summary>横へ進むつむじ風を成長させ、層ごとに回転する風の帯を描く。</summary> */
  function whirlwind(phase) {
    if(phase<-.38||phase>.58) return;
    const p=Math.min(1,(phase+.38)/.38);
    const x=(.32+.42*p)*w, y=h*(.87-Math.max(0,phase)*.6);
    ctx.save();
    ctx.globalAlpha=Math.min(1,(.58-phase)*3.4);
    for(let i=0;i<12;i++) {
      const a=phase*22-i*.81;
      const radius=(6+i*4.2)*unit*p;
      const cx=x+Math.sin(a)*radius*.16, cy=y-i*unit*5.5*p;
      if(!p) continue;
      for(const [color,thickness] of [['#068c99',6],['#5fffc9',4],['white',1.6]]) {
        ctx.beginPath();
        ctx.ellipse(cx,cy,radius,radius*.23,-.14,a,a+Math.PI*1.53);
        ctx.strokeStyle=color;ctx.lineWidth=unit*thickness*p;ctx.stroke();
      }
      spark(cx+Math.cos(a)*radius,cy+Math.sin(a)*radius*.23,unit*3*p,'#efff91');
    }
    ctx.restore();
  }

  /** <summary>最速の正解には金色の交差斬りで追撃し、加点と撃破処理は増やさない。</summary> */
  function followUp(phase) {
    if(phase<.16||phase>.56) return;
    const p=(phase-.16)/.4;
    ctx.save();
    ctx.globalAlpha=1-p;
    ctx.translate(.748*w,.61*h);
    for(const direction of [1,-1]) {
      ctx.save();
      ctx.rotate(direction*.58);
      const reach=unit*68*Math.min(1,p*6);
      for(const [color,r] of [['#ec5a1b',6],['#ffec2b',4],['#fff',2]]) {
        ctx.fillStyle=color;
        ctx.beginPath();ctx.moveTo(-reach,0);ctx.lineTo(0,-r*unit);
        ctx.lineTo(reach,0);ctx.lineTo(0,r*unit);ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** <summary>選ばれた技に共通の星や破片を重ねる。</summary> */
  function impact(t,phase,action) {
    const {move,critical}=action;
    const boost=move==='thunder';
    if(move==='fire') fireball(phase);
    if(move==='ice') iceLances(phase);
    if(move==='wind') whirlwind(phase);
    if(phase<-.12||phase>1) return;
    const k=Math.max(0,phase);
    ctx.save();
    if((boost||move==='slash') && k<.38) {
      ctx.globalAlpha=1-k/.38;
      const x=(.52+(phase+.12)*1.6)*w;
      ctx.lineCap='round';
      for (let i=0;i<(boost?3:1);i++) {
        for (const [color,l] of [[boost?'#ff781f':auras[level]||'#188dff',14],[boost?'#ffe632':'#4effff',8],['white',4]]) {
          ctx.beginPath();ctx.moveTo(x-w*.24,h*(.84-i*.26));
          ctx.quadraticCurveTo(x+w*.13,h*(.74+i*.17),x+w*.24,h*(.12+i*.28));
          ctx.lineWidth=unit*l;ctx.strokeStyle=color;ctx.stroke();
        }
      }
    }
    // 必殺技は稲妻を戦場に落とし、放射状に星を飛ばす。
    if(boost && k<.33) {
      ctx.globalAlpha=1-k/.33;
      for(let bolt=0;bolt<3;bolt++) {
        const root=w*(.59+.15*bolt);
        ctx.beginPath();ctx.moveTo(root+w*.05,0);
        for(let j=1;j<9;j++) ctx.lineTo(root+Math.sin(j*17+bolt)*unit*5,h*.09*j);
        for(const [color,width] of [['#ff8f00',7],['#fff22e',5],['#fff',2]]) {
          ctx.lineWidth=unit*width;ctx.strokeStyle=color;ctx.stroke();
        }
      }
    }
    if(phase>=0) {
      ctx.globalAlpha=Math.min(1,(1-k)*2);
      const n=boost?130:72;
      for(let i=0;i<n;i++) {
        const a=i*2.399, len=(.25+(i*.391%1))*h*Math.sqrt(k);
        const x=w*.748+Math.cos(a)*len, y=h*.64+Math.sin(a)*len+k*k*h*.65;
        const size=unit*(1-k)*(.7+i%5);
        const c=['#fff079','#fff','#ffb013','#83faff','#ffe536'][i%5];
        if(i%3===0) spark(x,y,size*2,c);
        else if(i%7===0) sprite('star',x,y,size*.16,size*.16,t*3);
        else {ctx.fillStyle=c;ctx.fillRect(x,y,size,size)}
      }
    }
    ctx.restore();
    // 追撃は破片の手前に重ねて金色の剣筋を見せる。
    if(critical) followUp(phase);
  }

  /** <summary>待機時の描画を抑え、命中と終了は経過時間で一度だけ通知する。</summary> */
  function frame(now) {
    requestAnimationFrame(frame);
    if(previous && !animation && (calm||now-previous<1000/40)) return;
    previous=now;
    const t=calm?0:now/1000;
    const action=animation;
    const phase=action?(now-action.start-action.delay)/900:-1;
    const boost=action?.move==='thunder';
    if(action && phase>=0 && !action.struck) {
      action.struck=true;
      special.classList.remove('show');
      hit.classList.add('show');
      banner.classList.add('show');
      action.onHit();
    }
    const time=calm?(phase>=0?1:-1):phase;
    ctx.clearRect(0,0,w,h);
    ctx.save();
    if(time>0 && time<.2) ctx.translate(Math.sin(time*121)*unit*1.7,Math.cos(time*142)*unit);
    ambient(t);
    if(boost && !calm) focus(t,Math.max(0,Math.min(1,1-time*3)));
    for(const f of foes) monster(f,t,time,action?.move);
    // 遠距離の技では発射に合わせて剣を振り、勇者はその場に踏みとどまる。
    const ranged=action && !boost && action.move!=='slash';
    const swingTime=ranged && !calm?time+.24:time;
    const motion=Math.max(0,Math.min(1,1+swingTime*4,1.5-swingTime*2.9));
    const swing=motion*(swingTime<0?-.9+Math.max(0,1+swingTime*12)*2:1.2);
    hero(t,ranged?motion*.09:motion,swing,boost && time<0 && !calm?1:0);
    if(action && !calm) impact(t,time,action);
    ctx.restore();
    if(action && phase>=(calm?.65:1)) {
      animation=null;
      foes=[];
      hit.classList.remove('show');
      banner.classList.remove('show');
      action.onEnd();
    }
  }

  /** <summary>一回の攻撃で表示する撃破数と加点を固定する。</summary> */
  function play({count,gain,move,bonus,critical},onHit,onEnd) {
    const technique=moves[move],boost=move==='thunder';
    banner.style.setProperty('--element',technique.color);
    banner.classList.toggle('critical',critical);
    document.querySelector('#moveName').textContent=technique.name+'！';
    document.querySelector('#speed').textContent=bonus?(critical?'おいうち！ ':'')+'はやさ +'+bonus:'';
    hit.innerHTML='<b>'+count+'</b> ひき！<small>+'+gain.toLocaleString('ja-JP')+' てん</small>';
    if(boost) special.classList.add('show');
    animation={move,critical,onHit,onEnd,start:performance.now(),delay:calm?(boost?430:40):technique.delay};
  }

  /** <summary>動きを抑えるときは待機モーションを止める。</summary> */
  function reduce(value) {calm=value; previous=0}
  /** <summary>連続正解数に合わせて剣の見た目を更新する。</summary> */
  function power(combo) {level=Math.min(3,Math.floor(combo/3));previous=0}
  requestAnimationFrame(frame);
  return {setup,play,reduce,power};
})();
