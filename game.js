'use strict';
// <summary>入力、出題、記録を管理する。攻撃中は一問につき一度だけ採点する。</summary>
(() => {
  /** <summary>IDで画面の部品を取得する。</summary> */
  function el(id) {return document.getElementById(id)}

  /** <summary>保存が無効な環境でも、既定値からプレイを開始する。</summary> */
  function load() {
    try {return JSON.parse(localStorage.getItem('dopa-keisan-battle-v1')) || {}}
    catch {return {}}
  }
  const saved=load();
  const kinds={add:'たしざん',sub:'ひきざん'};
  const signs={add:'＋',sub:'−'};
  let mode=saved.mode==='sub'?'sub':'add';
  let sound=saved.sound!==false;
  let music=saved.music!==false;
  let musicStarted=false;
  let calm=saved.calm??matchMedia('(prefers-reduced-motion: reduce)').matches;
  // ステージ記録と試練のランキングは足し算・引き算ごとに分ける。
  const best={add:saved.best?.add||{},sub:saved.best?.sub||{}};
  const limits=[1,3,5];
  // 試練の持ち時間はミリ秒。必殺技が出るたびに次の問題から少し短くする。
  const timing={initial:7000,step:500,every:5,min:4000,boss:2000,hard:2000};
  const trialRules='ミスか じかんぎれで ハートが 1こ へるよ。<br>'+
    '1もん '+timing.initial/1000+'びょうから スタート！<br>'+
    timing.every+'もん せいかいで '+timing.step/1000+'びょうずつ みじかく！<br>'+
    'さいたん '+timing.min/1000+'びょう。<br>2けた どうしは ＋'+timing.hard/1000+'びょう<br>ボスも ＋'+timing.boss/1000+'びょう！';
  let timerFrame;
  const trialBest={add:{},sub:{}};
  for(const kind of Object.keys(kinds)) {
    for(const n of limits) trialBest[kind][n]=Number(saved.trialBest?.[kind]?.[n])||0;
  }
  // 通常の設定や、名前を登録しなかったときの端末ベストとは別に保存する。
  const rankingKey='dopa-keisan-trial-ranking-v1';
  let ranking=readRanking(), temporary=false;
  let trial=null,practice=null;
  let trialLimit=limits.includes(saved.trialLimit)?saved.trialLimit:3;
  let stage=1,deck,index,score,combo,record,kills,charge,misses,review;
  let moves,elapsed,startedAt,assisted,speedTotal;
  let locked=false,wrong=false,entry='',noticeTimer,audio,settingRecord=false;
  const popup=el('popup'),content=el('content');

  /** <summary>通常のステージ別記録と試練のハート数別記録、操作設定を保存する。</summary> */
  function store() {
    try {localStorage.setItem('dopa-keisan-battle-v1',JSON.stringify({mode,sound,music,calm,best,trialLimit,trialBest}))}
    catch { /* このタブではそのまま遊べる。 */ }
  }

  /** <summary>名前は前後の空白と表記の揺れを整えて比較する。</summary> */
  function nickname(text) {
    return text.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/g,'').trim();
  }

  /** <summary>以前のランキングから、表示できる形式の記録だけを読み込む。</summary> */
  function readRanking() {
    try {
      const rows=JSON.parse(localStorage.getItem(rankingKey));
      if(!Array.isArray(rows)) return [];
      return rows.filter(r=>r && Object.hasOwn(kinds,r.mode) && limits.includes(r.limit) && typeof r.name==='string' &&
        nickname(r.name) && Array.from(r.name).length<=8 &&
        Number.isSafeInteger(r.score) && r.score>=0 && Number.isSafeInteger(r.right) && r.right>=0);
    } catch {return []}
  }

  /** <summary>同じ演算・ハート数・名前での最高点だけを残し、一度の挑戦を重複登録させない。</summary> */
  function registerScore(event) {
    event.preventDefault();
    if(!trial||trial.left!==0||trial.player) return;
    const field=el('playerName'),name=nickname(field.value);
    if(!name||Array.from(name).length>8) {
      el('nameError').textContent='なまえは 1〜8文字で 入れてね';
      field.focus();
      return;
    }
    // 別タブで先に登録された兄弟の記録も取り込む。
    if(!temporary) ranking=readRanking();
    const old=ranking.find(r=>r.mode===mode&&r.limit===trial.limit&&r.name===name);
    trial.player=name;
    trial.improved=!old||score>old.score;
    if(trial.improved) {
      const row={mode,limit:trial.limit,name,score,right:trial.right};
      if(old) Object.assign(old,row);
      else ranking.push(row);
      try {
        localStorage.setItem(rankingKey,JSON.stringify(ranking));
        temporary=false;
      } catch {
        // 保存できない環境では、ページを開いている間だけ順位を利用する。
        temporary=true;
      }
    }
    showRanking(trial.limit,true);
  }

  /** <summary>初回の操作で曲を開始し、消音中や別タブでは再生位置を保って止める。</summary> */
  function syncMusic() {
    const bgm=el('bgm');
    if(!sound||!music||!musicStarted||document.hidden) {
      bgm.pause();
      return;
    }
    // ブラウザが自動再生を止めた場合は、次のキー操作で再試行する。
    if(bgm.paused) bgm.play().catch(()=>{});
  }

  /** <summary>音程が変化する短い電子効果音を作る。</summary> */
  function beep(from,to,seconds,volume=.055,delay=0,wave='square') {
    if(!sound||!window.AudioContext) return;
    try {
      audio??=new AudioContext();
      if(audio.state==='suspended') audio.resume().catch(()=>{});
      const osc=audio.createOscillator(),gain=audio.createGain();
      const t=audio.currentTime+delay;
      osc.type=wave;
      osc.frequency.setValueAtTime(from,t);
      osc.frequency.exponentialRampToValueAtTime(to,t+seconds);
      gain.gain.setValueAtTime(.0001,t);
      gain.gain.linearRampToValueAtTime(volume,t+.008);
      gain.gain.exponentialRampToValueAtTime(.0001,t+seconds);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);osc.stop(t+seconds);
    } catch { /* 効果音を再生できなくても回答は受け付ける。 */ }
  }

  /** <summary>設定を画面と演出に反映する。</summary> */
  function apply() {
    el('sound').setAttribute('aria-pressed',String(sound));
    syncMusic();
    document.documentElement.classList.toggle('calm',calm);
    Battle.reduce(calm);
  }

  /** <summary>配列の順序を均等に混ぜる。</summary> */
  function shuffle(list) {
    for(let i=list.length-1;i>0;i--) {
      const j=Math.floor(Math.random()*(i+1));
      [list[i],list[j]]=[list[j],list[i]];
    }
    return list;
  }

  // 大きい数と小さい数の組から、足し算と、その逆の引き算を作る。
  const courses=[
    {add:'こたえが 10まで',sub:'10までの かず',x:6,y:3},
    {add:'20までの かず',sub:'20までの かず',x:12,y:5},
    {add:'くりあがり',sub:'くりさがり',x:8,y:7},
    {add:'50までの かず',sub:'50までの かず',x:27,y:6},
    {add:'2けた どうし',sub:'2けた どうし',x:32,y:24},
    {add:'2けたで くりあがり',sub:'2けたで くりさがり',x:46,y:28}
  ];

  /** <summary>足してできる数と一の位で、繰り上がりと繰り下がりの有無をそろえる。</summary> */
  function inCourse(level,x,y) {
    const sum=x+y, carry=x%10+y%10>=10;
    switch(level) {
      case 1: return sum<=10;
      case 2: return x>=10 && (sum<20 || y===10&&x===10);
      case 3: return x<10 && sum>10;
      case 4: return x>=20 && sum<=50 && y<10;
      case 5: return y>=10 && !carry;
      case 6: return y>=10 && carry;
    }
  }

  /** <summary>計算の種類と穴の位置から、表示する式と入力すべき答えを決める。</summary> */
  function question(x,y,blank=2) {
    const sum=x+y;
    // 足し算は左右を混ぜ、引き算は必ず大きい数から引く。
    const [a,b,result]=mode==='sub' ? [sum,y,x] :
      Math.random()<.5 ? [x,y,sum] : [y,x,sum];
    return {a,b,result,blank,answer:[a,b,result][blank]};
  }

  /** <summary>同じ組を使わずに通常9問とボス1問を選ぶ。7面以降も最高難度を保つ。</summary> */
  function questions() {
    const level=Math.min(stage,courses.length);
    const pairs=[];
    // 答えも途中の数も2桁まで。引き算では大小両方の引く数を練習できる。
    for(let x=1;x<99;x++) {
      for(let y=1;y<=x && x+y<=99;y++) {
        if(!inCourse(level,x,y)) continue;
        const swap=mode==='sub' && level!==2 && level!==4 && Math.random()<.5;
        pairs.push(swap?[y,x]:[x,y]);
      }
    }
    const pack=shuffle(pairs).slice(0,10).map(([x,y],i)=>
      question(x,y,i<9?2:level>=3&&Math.random()<.5?0:1));
    // 最初の戦闘では複数の敵を見せる。
    const first=pack.findIndex((q,i)=>i<9&&q.result>=4);
    if(first>0) [pack[0],pack[first]]=[pack[first],pack[0]];
    return pack;
  }

  /** <summary>選択画面とクリア画面に、練習する式の例を表示する。</summary> */
  function example(course,kind) {
    const {x,y}=course;
    return kind==='add'?x+' ＋ '+y:(x+y)+' − '+y;
  }

  /** <summary>次のステージで練習する範囲を予告する。</summary> */
  function preview(number) {
    const course=courses[Math.min(number,courses.length)-1];
    return course[mode]+'（'+example(course,mode)+'）';
  }

  /** <summary>現在の演算をボタンと配色に反映する。</summary> */
  function displayMode() {
    el('mode').querySelector('span').textContent=kinds[mode];
    el('mode').querySelector('b').textContent=signs[mode];
    el('mode').setAttribute('aria-label',kinds[mode]+'・けいさんと ステージを えらぶ');
    document.querySelector('main').dataset.mode=mode;
  }

  /** <summary>動きを抑える設定では弾む効果を省く。</summary> */
  function bounce(node,shake=false) {
    if(calm) return;
    const steps=shake?['0','-9px','9px','-6px','0']:['1','1.18','1'];
    node.animate({[shake?'translate':'scale']:steps},{duration:shake?280:210,easing:'ease-out'});
  }

  /** <summary>短い助言を戦場の下に表示する。</summary> */
  function notice(message='') {
    clearTimeout(noticeTimer);
    el('encourage').textContent=message;
    el('encourage').classList.toggle('show',!!message);
    if(message) noticeTimer=setTimeout(()=>notice(),1850);
  }

  /** <summary>ゲージの色、数、読み上げ用の値を同期する。</summary> */
  function meter() {
    el('charge').textContent=charge;
    const bar=el('meter');
    bar.setAttribute('aria-valuenow',charge);
    bar.classList.toggle('full',charge===5);
    [...bar.children].forEach((part,i)=>part.classList.toggle('lit',i<charge));
    el('attack').classList.toggle('ready',charge===4);
  }

  /** <summary>入力値と正誤の表示を初期化する。</summary> */
  function input(text) {
    entry=text;
    wrong=false;
    el('answer').textContent=entry;
    el('answer').className='';
    notice();
  }

  /** <summary>コンボの見た目と剣の強さを同期する。</summary> */
  function refreshCombo() {
    el('combo').textContent=combo;
    el('chain').classList.toggle('hot',combo>=3);
    Battle.power(combo);
  }

  /** <summary>問題を解ける間だけ計測し、メニューや裏のタブで過ごした時間を除く。</summary> */
  function syncTimer() {
    const now=performance.now();
    if(startedAt!=null) elapsed+=now-startedAt;
    startedAt=locked||popup.open||document.hidden ? null : now;
    // 休憩や攻撃中は表示の更新も止め、再開時に二重で動かさない。
    cancelAnimationFrame(timerFrame);
    el('countdown').hidden=!trial||locked;
    if(trial&&startedAt!=null) countdown();
  }

  /** <summary>速さボーナスと同じ実測時間から、今の回答の残り時間を求める。</summary> */
  function timeLeft() {
    return trial.duration-elapsed-(startedAt==null?0:performance.now()-startedAt);
  }

  /** <summary>残り秒数とバーを更新し、時間切れならこの回答を一度だけミスにする。</summary> */
  function countdown() {
    const left=timeLeft();
    if(left<=0) {
      miss(true);
      return;
    }
    const seconds=(Math.ceil(left/100)/10).toFixed(1);
    if(el('seconds').textContent!==seconds) el('seconds').textContent=seconds;
    el('countdown').classList.toggle('urgent',left<=1500);
    el('timeBar').style.transform='scaleX('+left/trial.duration+')';
    timerFrame=requestAnimationFrame(countdown);
  }

  /** <summary>ヒントなしの一発正解に、回答時間に応じた追加点を付ける。</summary> */
  function speedBonus() {
    if(assisted||misses.has(index)) return 0;
    if(elapsed<=3000) return 150;
    if(elapsed<=5000) return 100;
    if(elapsed<=8000) return 50;
    return 0;
  }

  /** <summary>入力欄を空欄の位置に置き、復習でも元の式を再現する。</summary> */
  function showEquation({a,b,result,blank}) {
    const equation=el('equation');
    const terms=[a,b,result].map((n,i)=>i===blank
      ? '<output id="answer" aria-label="こたえ"></output>'
      : '<b id="'+['a','b','result'][i]+'">'+n+'</b>');
    equation.innerHTML=terms[0]+'<span class="operator">'+signs[mode]+'</span>'+terms[1]+'<span>＝</span>'+terms[2];
    equation.classList.toggle('missing',blank!==2);
    equation.classList.toggle('wide',[a,b,result].filter((n,i)=>i!==blank&&n>=10).length===2);
    el('questionType').textContent=blank===2?'もんだい':'あなうめ';
  }

  /** <summary>問題番号とボス戦の表示を切り替える。</summary> */
  function ask() {
    const current=deck[index];
    const boss=!review && index===deck.length-1;
    locked=false;
    showEquation(current);
    input('');
    el('turn').textContent=index+1;
    el('total').textContent=deck.length;
    el('stage').textContent=review?'ふくしゅう':boss?'BOSS':'STAGE '+stage;
    el('score').textContent=score.toLocaleString('ja-JP');
    refreshCombo();
    meter();
    // たとえば 7 ＋ ？ ＝ 10 では、3を入力して10体を倒す。
    Battle.setup(current.result,stage,boss);
    bounce(el('equation'));
    // 前の演出が終わってから、新しい一問の計測を始める。
    assisted=false;
    if(trial) {
      const reduction=Math.floor(trial.right/timing.every)*timing.step;
      // 二桁同士と穴埋めでは考える時間をそれぞれ追加する。
      trial.duration=Math.max(timing.min,timing.initial-reduction)
        +(current.a>=10&&current.b>=10?timing.hard:0)+(boss?timing.boss:0);
    }
    elapsed=0;
    startedAt=null;
    syncTimer();
    if(boss) {notice('ボスだ！ ？ に 入る 数は？'); beep(180,70,.56,.09)}
    else if(trial&&index===0&&stage>1) notice('ステージ '+(stage-1)+' クリア！ '+trial.right+'もん せいかい！');
    else if(current.blank!==2) notice('？ に 入る 数を こたえよう！');
    else if(charge===4) notice('あと 1 もんで ひっさつ！');
    else if(combo && combo%3===0) notice(combo+' コンボ！ けんが パワーアップ！');
  }

  /** <summary>通常ステージか、間違えた問題だけの復習を開始する。</summary> */
  function start(retry=null) {
    deck=retry||questions();
    review=!!retry;
    index=score=kills=record=combo=charge=speedTotal=0;
    moves=[];
    settingRecord=false;
    misses=new Set();
    displayMode();
    popup.close();
    ask();
  }

  /** <summary>メニューと結果画面の共通枠を表示する。</summary> */
  function dialog(title,body,closable=true) {
    el('title').textContent=title;
    el('close').hidden=!closable;
    content.innerHTML=body;
    popup.scrollTop=0;
    content.querySelectorAll('canvas[data-art]').forEach(Art.paint);
    // 結果表示と同時にスマホのキーボードが開いたり、先頭のハートが選択中に見えたりしないようにする。
    const focusTitle=!!(el('playerName')||el('rankList'));
    el('title').toggleAttribute('autofocus',focusTitle);
    if(!popup.open) popup.showModal();
    else if(focusTitle) el('title').focus();
    else (closable?el('close'):content.querySelector('button'))?.focus();
    syncTimer();
  }

  /** <summary>試練とランキングに共通のハート数選択ボタンを作る。</summary> */
  function livesChoices() {
    const choices=limits.map(n=>'<button data-lives="'+n+'" aria-label="ハート'+n+'こ">'+
      '<canvas data-art="heart"></canvas>'+n+'</button>').join('');
    return '<div class="lives-choice">'+choices+'</div>';
  }

  /** <summary>現在のハート数を強調し、表示中の記録を切り替える。</summary> */
  function bindLives(initial,update) {
    const buttons=content.querySelectorAll('[data-lives]');
    const select=n=>{
      for(const button of buttons) button.setAttribute('aria-pressed',String(Number(button.dataset.lives)===n));
      update(n);
    };
    for(const button of buttons) button.onclick=()=>select(Number(button.dataset.lives));
    select(initial);
  }

  /** <summary>同点の子には同じ順位を付け、登録した子の行を強調する。</summary> */
  function renderRanks(limit,fromResult) {
    const entries=ranking.filter(r=>r.mode===mode&&r.limit===limit).sort((a,b)=>b.score-a.score);
    const board=el('rankList'), message=el('rankMessage');
    board.replaceChildren();
    message.textContent=entries.length?'ひとりずつの ベストスコア':'まだ きろくが ないよ';
    let place=0;
    entries.forEach((r,i)=>{
      if(i===0||r.score!==entries[i-1].score) place=i+1;
      const row=document.createElement('li');
      row.dataset.place=place;
      row.innerHTML='<b class="medal">'+place+'</b><div><span class="rank-name"></span>'+
        '<small>'+r.right+'もん せいかい</small></div><b class="rank-score">'+r.score.toLocaleString('ja-JP')+' pt</b>';
      // 自由入力の名前をHTMLとして解釈しない。
      row.querySelector('.rank-name').textContent=r.name;
      if(fromResult&&limit===trial.limit&&r.name===trial.player) {
        row.classList.add('mine');
        message.textContent=r.name+'　'+place+'い！';
        const detail=document.createElement('span');
        detail.textContent=trial.improved?'ベストこうしん！':'ベストは '+r.score.toLocaleString('ja-JP')+'てん';
        message.append(detail);
      }
      board.append(row);
    });
    board.scrollTop=0;
    board.querySelector('.mine')?.scrollIntoView({block:'nearest'});
  }

  /** <summary>開始前・結果画面のどちらからでもハート数別の順位を確認できるようにする。</summary> */
  function showRanking(initial,fromResult=false) {
    if(!temporary) ranking=readRanking();
    let selected=initial;
    dialog(kinds[mode]+' ランキング',
      livesChoices()+
      '<div id="rankMessage" class="speed-result" role="status"></div>'+
      '<ol id="rankList" aria-label="スコアの じゅんばん"></ol>'+
      '<p class="device-note">'+(temporary?'ほぞん できなかったよ。このページを とじると きえるよ。':'このブラウザだけの ランキングだよ')+'</p>'+
      (fromResult?'<button class="gold" id="swapPlayer">こうたいして あそぶ</button>':'')+
      '<button id="rankBack">もどる</button>',false);
    bindLives(initial,n=>{selected=n;renderRanks(n,fromResult)});
    if(fromResult) el('swapPlayer').onclick=()=>beginTrial(selected);
    el('rankBack').onclick=()=>fromResult?showTrialResult():chooseTrial(selected);
  }

  /** <summary>選択中のハート数とその条件での端末ベストを表示する。</summary> */
  function chooseTrial(initial=trialLimit) {
    let selected=initial;
    dialog(kinds[mode]+'の しれん',
      '<button id="showRanking" class="ranking-link"><canvas data-art="cup"></canvas>ランキング</button>'+
      '<p>ステージ1から ヒントなしで ちょうせん！<br>'+trialRules+'</p>'+
      '<div>ハートの 数を えらぼう</div>'+
      livesChoices()+
      '<div id="personalBest" class="speed-result" aria-live="polite"></div>'+
      '<button id="beginTrial" class="gold">しれん スタート！</button>'+
      (trial?'<button id="leaveTrial">れんしゅうに もどる</button>':''),!trial);
    bindLives(initial,n=>{
      selected=n;
      el('personalBest').textContent='みんなのベスト　'+trialBest[mode][n].toLocaleString('ja-JP')+' てん';
    });
    el('showRanking').onclick=()=>showRanking(selected);
    el('beginTrial').onclick=()=>beginTrial(selected);
    if(trial) el('leaveTrial').onclick=returnToPractice;
  }

  /** <summary>試練中だけ演算の切り替えとヒントをハート・最高点に置き換える。</summary> */
  function trialDisplay() {
    const active=!!trial;
    document.querySelector('main').classList.toggle('in-trial',active);
    el('trial').setAttribute('aria-label',active?'しれんを ひとやすみ':'しれんモード');
    el('mode').hidden=el('hint').hidden=active;
    el('hearts').hidden=el('trialBest').hidden=!active;
    if(!active) return;
    el('highScore').textContent=trialBest[mode][trial.limit].toLocaleString('ja-JP');
    const hearts=el('hearts');
    hearts.innerHTML='<canvas data-art="heart"></canvas>'.repeat(trial.limit);
    for(const [i,heart] of [...hearts.children].entries()) {
      Art.paint(heart);
      heart.classList.toggle('spent',i>=trial.left);
    }
    hearts.classList.toggle('last',trial.left===1);
    hearts.setAttribute('aria-label','のこり ハート '+trial.left+'こ');
  }

  /** <summary>通常練習をその場で中断し、試練では全員同じ出題範囲から始める。</summary> */
  function beginTrial(limit) {
    if(!trial) {
      practice={stage,deck,index,score,combo,record,kills,charge,misses,review,
        moves,elapsed,assisted,speedTotal,wrong,entry,settingRecord};
    }
    trialLimit=limit;
    trial={limit,left:limit,right:0,previousBest:trialBest[mode][limit]};
    store();
    stage=1;
    trialDisplay();
    start();
    musicStarted=true;
    syncMusic();
    beep(360,1180,.28,.06,0,'triangle');
  }

  /** <summary>試練に入る前の式、回答途中の数字、計測時間と記録を復元する。</summary> */
  function returnToPractice() {
    trial=null;
    trialDisplay();
    ({stage,deck,index,score,combo,record,kills,charge,misses,review,
      moves,speedTotal,settingRecord}=practice);
    popup.close();
    displayMode();
    ask();
    input(practice.entry);
    ({elapsed,assisted,wrong}=practice);
    if(wrong) el('answer').className='wrong';
    practice=null;
  }

  /** <summary>試練をやめる操作と再開を分け、誤タップで記録を失わないようにする。</summary> */
  function pauseTrial() {
    dialog(kinds[mode]+'の しれん',
      '<p>ステージ '+stage+'　'+trial.right+'もん せいかい！<br>のこり ハート '+trial.left+'こ</p>'+
      '<div class="result">'+score.toLocaleString('ja-JP')+' pt</div>'+
      '<button class="gold" id="resumeTrial">つづける</button>'+
      '<button id="leaveTrial">しれんを おえて れんしゅうへ</button>');
    el('resumeTrial').onclick=()=>popup.close();
    el('leaveTrial').onclick=returnToPractice;
  }

  /** <summary>ハートが尽きたら、最終成績と最後の問題の正しい式を見せる。</summary> */
  function finishTrial() {
    locked=true;
    notice();
    showTrialResult();
    const improved=score>trial.previousBest;
    beep(improved?490:360,improved?1450:115,.56,.08,0,'triangle');
  }

  /** <summary>以前遊んだ子の名前をワンタップで入力できるようにする。</summary> */
  function bindNameForm() {
    if(!temporary) ranking=readRanking();
    const field=el('playerName');
    field.value=trial.draft||'';
    for(const name of new Set(ranking.map(r=>r.name))) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=name;
      button.onclick=()=>{
        field.value=name;
        el('nameError').textContent='';
      };
      el('nameChoices').append(button);
    }
    field.oninput=()=>{el('nameError').textContent=''};
    el('registerScore').onsubmit=registerScore;
  }

  /** <summary>終了した試練の得点だけを登録対象にし、登録後は本人の記録を表示する。</summary> */
  function showTrialResult() {
    const {a,b,result}=deck[index];
    const improved=score>trial.previousBest;
    const nameArea=trial.player
      ? '<div id="registered" class="speed-result"></div>'
      : '<form id="registerScore">'+
        '<label for="playerName">ランキングに のせる なまえ</label>'+
        '<div class="name-entry"><input id="playerName" type="text" placeholder="ニックネーム" autocomplete="off" enterkeyhint="done" aria-describedby="nameError">'+
        '<button type="submit" id="saveScore">とうろく</button></div>'+
        '<p id="nameError" role="alert"></p><div id="nameChoices"></div></form>';
    dialog('しれん おわり！',
      '<div><div class="result"><canvas data-art="cup"></canvas>'+score.toLocaleString('ja-JP')+' pt</div>'+
      '<div class="speed-result">ハート'+trial.limit+'こ　'+(improved?'ベストこうしん！':'ベスト '+trialBest[mode][trial.limit].toLocaleString('ja-JP')+' てん')+'</div></div>'+
      '<div>ステージ '+stage+'　'+trial.right+'もん せいかい！'+
      '<p class="trial-stats"><span>'+kills+' ひき げきは</span><span>さいだい '+record+' コンボ</span></p></div>'+
      '<div class="correction">'+(trial.timedOut?'じかんぎれ！ ':'')+'さいごの こたえ<b>'+a+' '+signs[mode]+' '+b+' ＝ '+result+'</b></div>'+
      nameArea+
      '<button id="showRanking" class="ranking-link">ランキングを みる</button>'+
      '<button class="gold" id="againTrial">もういちど ちょうせん！</button>'+
      '<div class="row"><button id="changeLives">ハートをかえる</button><button id="leaveTrial">れんしゅうへ</button></div>',false);
    if(trial.player) el('registered').textContent=trial.player+' の きろくを とうろくずみ';
    else bindNameForm();
    el('showRanking').onclick=()=>{
      // 順位を確認してから登録する場合も書きかけの名前を残す。
      trial.draft=el('playerName')?.value;
      showRanking(trial.limit,true);
    };
    el('againTrial').onclick=()=>beginTrial(trial.limit);
    el('changeLives').onclick=()=>chooseTrial();
    el('leaveTrial').onclick=returnToPractice;
  }

  /** <summary>ボス撃破後も得点、コンボ、ハートを引き継いで次の10問を始める。</summary> */
  function advanceTrial() {
    stage++;
    index=0;
    misses.clear();
    deck=questions();
    ask();
  }

  /** <summary>成績と自己ベストを表示し、次のステージか復習を選べるようにする。</summary> */
  function results() {
    const right=deck.length-misses.size;
    const stars=right===deck.length?3:right>=deck.length*.8?2:1;
    const level=Math.min(stage,courses.length);
    if(!review && score>(best[mode][level]||0)) {
      best[mode][level]=score;
      settingRecord=true;
      store();
    }
    const icons=[0,1,2].map(i=>'<canvas class="'+(i>=stars?'dim':'')+'" data-art="star"></canvas>').join('');
    // 同じ式でも、計算結果を求める問題と穴埋めは別々に復習する。
    const retry=[...misses].map(i=>deck[i]);
    dialog(review?'ふくしゅう クリア！':'ステージ '+stage+' クリア！',
      '<div class="stars" aria-label="星'+stars+'こ">'+icons+'</div>'+
      '<div>いっぱつ せいかい　'+right+' / '+deck.length+' もん</div>'+
      (review?'':'<div><div class="result">'+score.toLocaleString('ja-JP')+' pt</div>'+
      (speedTotal?'<div class="speed-result">はやさボーナス　+'+speedTotal.toLocaleString('ja-JP')+' てん</div>':'')+
      '<p>'+(settingRecord?'ベストこうしん！ ':'')+'さいこう '+(best[mode][level]||0).toLocaleString('ja-JP')+' てん</p></div>')+
      '<p>'+kills+' ひき げきは　さいだい '+record+' コンボ</p>'+
      (retry.length?'<button id="review">にがてな '+retry.length+' もんを ふくしゅう</button>':'')+
      '<button class="gold" id="next">つぎのステージへ ▶</button>'+
      '<p>つぎは '+preview(stage+1)+'</p>'+
      '<div class="row"><button id="again">もういちど</button><button id="choose">コースをえらぶ</button></div>',false);
    if(retry.length) el('review').onclick=()=>start(retry);
    el('next').onclick=()=>{stage++; start()};
    el('again').onclick=()=>start(review?deck:null);
    el('choose').onclick=()=>selectMode(true);
    beep(540,1550,.45,.06,0,'triangle');
  }

  /** <summary>当たった瞬間に得点を反映し、衝撃音を重ねる。</summary> */
  function strike({count,gain,move,bonus,critical}) {
    score+=gain;
    speedTotal+=bonus;
    kills+=count;
    if(trial) {
      trial.right++;
      // 途中で終了しても、そこまでの最高点は残す。
      if(score>trialBest[mode][trial.limit]) {
        trialBest[mode][trial.limit]=score;
        el('highScore').textContent=score.toLocaleString('ja-JP');
        store();
      }
    }
    el('score').textContent=score.toLocaleString('ja-JP');
    el('report').textContent='せいかい！ '+count+' ひき げきは。'+gain+' てん！'+
      (bonus?' はやさボーナス '+bonus+' てんを ふくむ。':'');
    bounce(el('points'));
    beep(200,34,.33,.15,0,'triangle');
    // 衝撃音の上に技ごとの音色を重ね、最速のときは追撃にも音を付ける。
    if(move==='ice') {
      for(let i=0;i<4;i++) beep(1800+i*240,1100,.24,.05,i*.036,'sine');
    } else if(move==='fire') {
      beep(320,40,.42,.1,0,'sawtooth');
      beep(125,32,.5,.14,.07,'sine');
    } else if(move==='wind') {
      beep(430,1700,.38,.055,0,'triangle');
      beep(1050,180,.29,.048,.12,'triangle');
    } else {
      beep(move==='thunder'?1580:970,130,.15,.055,0,'sawtooth');
      beep(740,1480,.29,.07,.08,'sine');
      if(move==='thunder') beep(95,30,.85,.22,.05,'sine');
    }
    if(critical) beep(1900,240,.17,.045,.18,'square');
  }

  /** <summary>誤答と時間切れを同じ条件で数え、ハートが残っていれば同じ式に再挑戦する。</summary> */
  function miss(timedOut=false) {
    misses.add(index);
    combo=0;
    refreshCombo();
    // 途中まで入力した数字は時間切れで消し、誤答は次の入力まで赤く残す。
    if(timedOut) input('');
    else {
      wrong=true;
      el('answer').className='wrong';
    }
    beep(250,138,.2,.07,0,'triangle');
    bounce(el('answer'),true);
    if(!trial) {
      notice('おしい！ もういちど！');
      return;
    }
    trial.left--;
    trial.timedOut=timedOut;
    trialDisplay();
    bounce(el('hearts'),true);
    if(!trial.left) {
      finishTrial();
      return;
    }
    // 締め切り直前の誤答でハートを続けて失わないようにする。速さボーナスは復活させない。
    elapsed=0;
    startedAt=null;
    syncTimer();
    notice((timedOut?'じかんぎれ！ ':'おしい！ ')+'のこり ハート '+trial.left+'こ！');
  }

  /** <summary>誤答は同じ式のまま、正答は演出が終わってから進める。</summary> */
  function submit() {
    if(!entry||wrong) {
      notice(wrong?'べつの こたえを いれてね':'こたえを いれてね');
      bounce(el('answer'),true);
      return;
    }
    const {result:count,answer}=deck[index];
    if(Number(entry)!==answer) {
      miss();
      return;
    }

    locked=true;
    syncTimer();
    notice();
    const boost=++charge===5;
    // 必殺技の間の4問でひと通りの技が出るようにする。
    if(!moves.length&&!boost) moves=shuffle(['slash','ice','fire','wind']);
    const speed=speedBonus();
    const multiplier=boost?2:1;
    const attack={
      count, move:boost?'thunder':moves.pop(), critical:speed===150,
      bonus:speed*multiplier, gain:((count+combo)*10+speed)*multiplier
    };
    record=Math.max(record,++combo);
    meter();
    refreshCombo();
    el('answer').className='correct';
    bounce(el('chain'));
    beep(boost?150:370,boost?1800:1100,boost?.83:.2,.06,0,'triangle');
    Battle.play(attack,()=>strike(attack),()=>{
      if(boost) charge=0;
      if(++index<deck.length) ask();
      else if(trial) advanceTrial();
      else results();
    });
  }

  /** <summary>数字と消去をキーボード、タッチで共通処理する。</summary> */
  function key(button) {
    if(locked||popup.open||document.hidden||!button) return;
    // 次の描画を待つ間に期限が来た場合も、時間外の入力を受け付けない。
    if(trial&&timeLeft()<=0) {miss(true);return}
    musicStarted=true;
    syncMusic();
    if(button.id==='attack') {submit();return}
    if(button.id==='erase') {
      input(entry.slice(0,-1));
      beep(445,250,.09,.035);
    } else {
      if(wrong||entry==='0') input('');
      if(entry.length===2) {bounce(el('answer'),true);return}
      input(entry+button.dataset.digit);
      beep(530+Number(button.dataset.digit)*27,890,.085,.04);
      bounce(el('answer'));
    }
  }

  /** <summary>10個ずつ並べた星で、足した数や取り除いた数を色分けする。</summary> */
  function starHint(a,b,add) {
    let stars='';
    for(let i=0;i<(add?a+b:a);i++) {
      const color=add?(i>=a?'extra':''):(i>=a-b?'removed':'');
      stars+='<span class="'+color+'"><canvas data-art="star"></canvas></span>';
    }
    return '<div class="groups" aria-hidden="true">'+stars+'</div>';
  }

  /** <summary>穴埋めを逆の計算に直し、小さい数は星、大きい数は分解してヒントを出す。</summary> */
  function hint() {
    if(locked||trial) return;
    assisted=true;
    const {a,b,result,blank}=deck[index];
    let left=a,right=b,add=mode==='add';
    if(blank!==2) {
      if(add) { left=result; right=blank===0?b:a; add=false }
      else if(blank===0) { left=result; right=b; add=true }
      else right=result;
    }
    const op=add?' ＋ ':' − ';
    const title=blank===2?'ヒント':'？ を みつけよう';
    let tip='';
    if((add?left+right:left)<=20) {
      tip=starHint(left,right,add)+'<p>'+(add?'きいろと みずいろの 星を あわせよう！':'けした 星を のぞくと、のこりは いくつ？')+'</p>';
    } else {
      // 先に十の位を計算する。一桁なら区切りのよい十まで進む。
      const first=right>=10?right-right%10:add?10-left%10:left%10;
      if(first>0&&first<right) {
        const mid=add?left+first:left-first;
        tip='<p>'+right+' を '+first+' と '+(right-first)+' に わけよう</p>'+
          '<div class="steps">'+left+op+first+' ＝ '+mid+'<br>'+mid+op+(right-first)+' ＝ ？</div>';
      } else {
        const tens=Math.floor(left/10),units=left%10;
        tip=right>=10
          ? '<p>10の まとまりは '+tens+op+right/10+' こ。<br>一のくらいは '+units+' のままだよ。</p>'
          : '<p>一のくらいから けいさんしよう！</p><div class="steps">'+
            (units<right&&!add?'10 を かりて '+(units+10):units)+op+right+' ＝ ？</div>';
      }
    }
    dialog(title,(blank!==2?'<p>こんな しきに かえてみよう！</p>':'')+
      '<div class="result">'+left+op+right+' ＝ ？</div>'+tip+
      '<button id="back" class="gold">もどって とく</button>');
    el('back').onclick=()=>popup.close();
  }

  /** <summary>演算を切り替えて式の見本を確認し、選んだステージから練習を始める。</summary> */
  function selectMode(after=false) {
    let selected=mode;
    const choices=Object.keys(kinds).map(kind=>'<button data-kind="'+kind+'">'+
      '<b>'+signs[kind]+'</b>'+kinds[kind]+'</button>').join('');
    dialog('コースを えらぼう','<div class="row">'+choices+'</div>'+
      '<p>どこから はじめる？</p><div id="courses"></div>'+
      (!after&&(index||stage>1)?'<p>かえると そのステージの 1もんめからだよ</p>':'')+
      (after?'<button id="resultBack">もどる</button>':''),!after);
    if(after) el('resultBack').onclick=results;

    /** <summary>選択中の計算に対応するステージ名と式を並べる。</summary> */
    function showCourses(kind) {
      selected=kind;
      for(const button of content.querySelectorAll('[data-kind]')) {
        button.setAttribute('aria-pressed',String(button.dataset.kind===selected));
      }
      el('courses').innerHTML=courses.map((course,i)=>{
        const current=kind===mode && stage===i+1;
        return '<button data-first="'+(i+1)+'" class="'+(current?'active':'')+'">'+
          '<b>'+(i+1)+'</b><span>'+course[kind]+'</span><strong>'+example(course,kind)+'</strong></button>';
      }).join('');
    }
    for(const button of content.querySelectorAll('[data-kind]')) {
      button.onclick=()=>showCourses(button.dataset.kind);
    }
    el('courses').onclick=event=>{
      const button=event.target.closest('[data-first]');
      if(!button) return;
      const first=Number(button.dataset.first);
      if(!after&&selected===mode&&stage===first) {popup.close();return}
      mode=selected;
      stage=first;
      store();
      start();
    };
    showCourses(mode);
  }

  /** <summary>基本ルールと動きの設定を開く。</summary> */
  function settings() {
    if(locked) return;
    const rules=trial
      ? 'しれんは ヒントなし！<br>'+trialRules+'<br>10もんめは ボスの あなうめ！<br>トロフィーを おすと ひとやすみ。'
      : '10もんめは ボスの あなうめ！<br>？ に 入る かずを 入れよう。<br>右がわの かずだけ たおせるよ。<br>いっぱつで 8もんなら 星2こ、ぜんもんなら 星3こ！';
    dialog('あそびかた',
      '<p class="help">こたえを 入れて「こうげき」！<br>ステージが すすむと 数が 大きくなるよ。<br>1ぴき 10てん。れんぞく せいかいで コンボボーナス！ 3・6・9コンボで けんが パワーアップ！<br>5もん せいかいで ひっさつが 出て、てんすう 2ばい！<br>'+rules+'</p>'+
      '<p class="help">ヒントなしで いっぱつ せいかい！<br>3びょうまで ＋150てん と おいうち！<br>5びょうまで ＋100てん<br>8びょうまで ＋50てん<br>'+(trial?'じかんないに こうげきしよう！':'ゆっくり といても だいじょうぶ！')+'</p>'+
      '<button id="music"></button><button id="motion"></button><p>キーボードは 数字、Enterでこうげき、<br>Backspaceで 1文字けせるよ。</p>'+
      '<button id="return" class="gold">バトルにもどる</button>');
    const update=()=>{
      el('music').textContent='BGM　'+(music?'ON':'OFF')+(sound?'':'（ミュート中）');
      el('music').setAttribute('aria-pressed',String(music));
      el('motion').textContent='うごきを ひかえる　'+(calm?'ON':'OFF');
    };
    el('music').onclick=()=>{music=!music;musicStarted=true;syncMusic();store();update()};
    el('motion').onclick=()=>{calm=!calm;apply();store();update()};
    el('return').onclick=()=>popup.close();
    update();
  }

  // ダイアログ表示中はブラウザ標準のフォーカス移動とボタン操作を優先する。
  el('keys').onclick=e=>key(e.target.closest('button'));
  el('sound').onclick=()=>{sound=!sound;musicStarted=true;apply();store();beep(540,900,.12)};
  // ループの先頭で一時停止するWebKitでも、再生中だった曲を続ける。
  el('bgm').addEventListener('seeked',event=>{
    if(event.target.paused && event.target.currentTime<.05) syncMusic();
  });
  document.addEventListener('visibilitychange',syncMusic);
  document.addEventListener('visibilitychange',syncTimer);
  popup.addEventListener('close',syncTimer);
  window.addEventListener('pagehide',()=>el('bgm').pause());
  window.addEventListener('pageshow',syncMusic);
  el('hint').onclick=hint;
  el('mode').onclick=()=>{if(!locked&&!trial) selectMode()};
  el('trial').onclick=()=>{if(!locked) trial?pauseTrial():chooseTrial()};
  el('settings').onclick=settings;
  el('close').onclick=()=>popup.close();
  popup.oncancel=e=>{if(el('close').hidden) e.preventDefault()};
  popup.onclick=e=>{if(e.target===popup&&!el('close').hidden) popup.close()};
  document.addEventListener('keydown',e=>{
    // 最後の回答でEnterを押し続けても、結果画面の再挑戦を自動で選ばない。
    if(popup.open&&e.repeat&&e.key==='Enter') e.preventDefault();
    if(popup.open||e.ctrlKey||e.altKey||e.metaKey) return;
    const digit=/^[0-9]$/.test(e.key);
    const button=digit?document.querySelector('[data-digit="'+e.key+'"]'):
      e.key==='Enter'?el('attack'):e.key==='Backspace'?el('erase'):null;
    if(!button) return;
    if(e.key==='Enter' && e.target.closest('button:focus-visible') && !entry && !locked) return;
    e.preventDefault();
    if(locked||e.repeat) return;
    key(button);
    button.classList.add('pressed');
    setTimeout(()=>button.classList.remove('pressed'),100);
  });
  apply();
  start();
})();
