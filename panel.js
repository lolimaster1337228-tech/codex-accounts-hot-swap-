/* Shared by the injected panel and the isolated preview. No credentials enter this UI. */
(() => {
  if (!window.codexAccounts || document.getElementById('ca-open')) return;
  const api = window.codexAccounts;
  const en = !/^ru\b/i.test(window.codexAccountsLocale || navigator.language || 'en');
  const t = (ru, english) => en ? english : ru;
  const style = document.createElement('style');
  style.textContent = `
  #ca-open{width:32px;height:32px;min-width:32px;display:grid;place-items:center;flex:none;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;cursor:pointer}#ca-open:hover{background:#ffffff16}#ca-open svg{width:18px;height:18px;display:block}#ca-open.ca-floating{position:fixed;right:18px;top:52px;z-index:10000;background:#262626}
  #ca-open,.ca button{font:13px system-ui;color:inherit;background:transparent;border:1px solid #ffffff25;border-radius:8px;padding:9px 13px;cursor:pointer}
  #ca-open{width:32px;height:32px;min-width:32px;padding:0;border:0;border-radius:50%;display:grid;place-items:center;line-height:1;color:#eee;background:transparent;box-shadow:none}.ca{color:#ececec;background:#242424;border:1px solid #ffffff20;border-radius:16px;padding:0;width:420px;max-width:calc(100vw - 32px);font:14px/1.5 system-ui;box-shadow:0 24px 90px #0007}
  .ca{position:fixed;inset:0;margin:auto;height:fit-content;max-height:calc(100vh - 48px);overflow:auto}.ca::backdrop{background:#0007}.ca header{padding:22px 24px 14px;display:flex;align-items:center;justify-content:space-between}.ca h2{font-size:19px;letter-spacing:-.3px;margin:0;font-weight:600}.ca .close{border:0;font-size:21px;padding:0 5px;color:#aaa}
  .ca .content{padding:0 16px}.ca .rows{max-height:300px;overflow:auto;display:grid;gap:4px}.ca .row{display:flex;align-items:center;border-radius:9px}.ca .row:hover{background:#ffffff09}.ca .choose{flex:1;min-width:0;text-align:left;border:0;display:flex;gap:12px;align-items:center;padding:12px 8px}.ca .avatar{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:50%;background:#ffffff12;font-size:13px}.ca .identity{min-width:0;flex:1}.ca .email{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca small{display:block;color:#a6a6a6;font-size:12px}.ca .mark{color:#a9d8bd;font-size:12px}.ca .remove{border:0;color:#999;font-size:20px;padding:8px 10px}.ca .remove:hover{color:#f2a5a5}.ca .add{margin:12px 8px;width:calc(100% - 16px);text-align:left}.ca footer{border-top:1px solid #ffffff13;padding:16px 24px 20px}.ca label{display:flex;align-items:center;gap:9px;cursor:pointer;font-size:13px}.ca input{accent-color:#b9d1c5;width:15px;height:15px}.ca .status{color:#aaa;font-size:12px;margin:10px 0 0;min-height:18px}.ca button:disabled{opacity:.45;cursor:default}.ca button:focus-visible,.ca input:focus-visible{outline:2px solid #bdcfc5;outline-offset:2px}.ca .empty{color:#aaa;margin:18px 8px}.ca .confirm-copy{padding:0 24px 20px;overflow-wrap:anywhere}.ca .confirm-actions{padding:0 24px 22px;display:flex;justify-content:flex-end;gap:8px}.ca .danger{color:#f0b0b0;border-color:#f0b0b050}.ca[open]{animation:ca-in .12s ease-out}@keyframes ca-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}@media(prefers-reduced-motion:reduce){.ca[open]{animation:none}}`;
  document.head.append(style);
  style.textContent += `.ca .quota{display:flex;gap:10px;margin-top:5px;flex-wrap:wrap;align-items:baseline}.ca .quota-line{color:#bdbdbd;font-size:11px;white-space:nowrap}.ca .quota-low{color:#e2af93}.ca .quota-blocked{font-size:10px;color:#bba18f}.ca .quota-reset{font-size:10px;color:#999}.ca .status{margin:0 24px 12px}.ca .status:empty{display:none}.ca .choose{padding:10px 8px}.ca header{padding:17px 20px 10px}.ca footer{padding:13px 20px}.ca .add{margin:10px 8px}.ca,.ca *{-webkit-app-region:no-drag}`;
  const open = document.createElement('button'); open.id = 'ca-open';open.type='button';open.setAttribute('aria-label',t('Аккаунты','Accounts'));open.title=t('Аккаунты','Accounts');open.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3"/><path d="M5.5 19a6.5 6.5 0 0 1 13 0"/></svg>';
  const panel = document.createElement('dialog'); panel.className = 'ca';
  panel.setAttribute('aria-labelledby', 'ca-title');
  panel.innerHTML = `<header><h2 id="ca-title">${t('Аккаунты','Accounts')}</h2><button class="close" aria-label="${t('Закрыть','Close')}">×</button></header><div class="content"><div class="rows"></div><div class="account-actions"><button class="add">＋ ${t('Добавить аккаунт','Add account')}</button><button class="import">⇧ ${t('Импортировать','Import')}</button></div></div><p class="status" role="status" aria-live="polite"></p>`;
  style.textContent += '.ca .account-actions{display:flex;gap:8px;margin:10px 8px}.ca .account-actions button{flex:1;min-width:0;margin:0;text-align:center;padding:9px 5px}';
  const confirm = document.createElement('dialog'); confirm.className = 'ca';
  const gear=document.createElement('button');gear.textContent='⚙';gear.title=t('Настройки автосмены','Automatic switching settings');gear.style.marginLeft='auto';panel.querySelector('header').insertBefore(gear,panel.querySelector('.close'));
  const count = document.createElement('span');
  count.style.cssText = 'color:#a6a6a6;font-size:12px;margin-left:8px';
  gear.before(count);
  const prefs=document.createElement('dialog');prefs.className='ca';
  prefs.innerHTML=`<header><h2>${t('Автосмена','Automatic switching')}</h2></header><div class="content" style="padding:0 24px 24px;display:grid;gap:14px"><label><input name="enabled" type="checkbox">${t('Включить автосмену','Enable automatic switching')}</label><label>${t('Когда остаток','When remaining')} <select name="triggerWindow"><option value="300">${t('5 часов','5 hours')}</option><option value="10080">${t('Неделя','Week')}</option></select></label><label>${t('Не больше','At most')} <input name="threshold" type="number" min="0" max="99" style="width:60px;height:auto"> %</label><small>${t('0% — лимит исчерпан','0% means exhausted')}</small><label>${t('Выбирать остаток','Choose remaining')} <select name="order"><option value="highest">${t('Наибольший','Highest')}</option><option value="lowest">${t('Наименьший','Lowest')}</option></select></label><label>${t('По лимиту','By window')} <select name="rankWindow"><option value="10080">${t('Неделя','Week')}</option><option value="300">${t('5 часов','5 hours')}</option></select></label><small>${t('Проверка раз в 15 минут. Смена с перезапуском, когда нет загруженных задач. Следующий аккаунт должен быть выше порога.','Checked every 15 minutes. Restarts only with no loaded tasks. Next account must be above the threshold.')}</small><button class="save">${t('Сохранить','Save')}</button><button class="cancel">${t('Отмена','Cancel')}</button><small class="error"></small></div>`;
  document.body.append(prefs);
  for(const note of prefs.querySelectorAll('small'))if(note.textContent.startsWith('Проверка раз')||note.textContent.startsWith('Checked every'))note.remove();
  const priorityNote=document.createElement('small');priorityNote.style.cssText='border-top:1px solid #ffffff20;padding-top:12px;line-height:1.6;white-space:pre-line';priorityNote.textContent=t('Автосмена — включает выбор другого аккаунта.\nКогда остаток / Не больше — какой лимит проверять и при каком остатке менять аккаунт. 0% — когда лимит исчерпан.\nВыбирать остаток / По лимиту — главный критерий выбора следующего аккаунта.\nЗатем — дополнительный критерий, если по главному остатки одинаковые.\nСохранить — применить настройки.','Automatic switching — enables choosing another account.\nWhen remaining / At most — which limit triggers a switch and at what remaining percentage. 0% means exhausted.\nChoose remaining / By window — the main criterion for choosing the next account.\nThen — breaks ties when the main percentages match.\nSave — applies your settings.');
  const secondary=document.createElement('label');secondary.innerHTML=`${t('Затем','Then')} <select name="secondWindow"><option value="0">${t('Не учитывать','Ignore')}</option><option value="300">${t('5 часов','5 hours')}</option><option value="10080">${t('Неделя','Week')}</option></select> <select name="secondOrder"><option value="highest">${t('Наибольший','Highest')}</option><option value="lowest">${t('Наименьший','Lowest')}</option></select>`;
  prefs.querySelector('.save').before(secondary);
  prefs.querySelector('.content').append(priorityNote);
  style.textContent+=`.ca select,.ca input[type=number]{appearance:auto;background:#333;color:#eee;border:1px solid #ffffff35;border-radius:6px;padding:5px 8px;font:inherit}.ca input[type=checkbox]{appearance:auto;opacity:1;position:static;width:18px;height:18px;flex:none}.ca .auto-toggle{display:flex;align-items:center;justify-content:space-between;padding:12px;border:1px solid #ffffff30;border-radius:9px;background:#ffffff08}.ca .auto-toggle[aria-checked=true]{border-color:#9fcbb0;background:#9fcbb018}.ca .auto-toggle .toggle-state{font-weight:600;color:#aaa}.ca .auto-toggle[aria-checked=true] .toggle-state{color:#b4dfc4}`;
  const enabledField=prefs.querySelector('[name=enabled]');
  const toggle=document.createElement('button');toggle.type='button';toggle.className='auto-toggle';toggle.setAttribute('role','switch');
  toggle.innerHTML=`<span>${t('Автосмена аккаунтов','Automatic switching')}</span><span class="toggle-state"></span>`;
  enabledField.parentElement.replaceWith(toggle);enabledField.hidden=true;prefs.append(enabledField);
  const drawToggle=()=>{toggle.setAttribute('aria-checked',String(enabledField.checked));toggle.querySelector('.toggle-state').textContent=enabledField.checked?t('● Включено','● Enabled'):t('○ Выключено','○ Disabled');};
  toggle.onclick=()=>{enabledField.checked=!enabledField.checked;drawToggle();};
  new MutationObserver(()=>{if(prefs.open)drawToggle();}).observe(prefs,{attributes:true,attributeFilter:['open']});
  drawToggle();
  gear.onclick=async()=>{try{const rule=await api.settings();const first=rule.priorities?.[0],second=rule.priorities?.[1];const fields={...rule,rankWindow:first?.window??rule.rankWindow,order:first?.order??rule.order,secondWindow:second?.window??0,secondOrder:second?.order??'highest'};for(const [key,value] of Object.entries(fields)){const field=prefs.querySelector(`[name="${key}"]`);if(field)field.type==='checkbox'?field.checked=value:field.value=value;}prefs.showModal();}catch{status.textContent=t('Не удалось открыть настройки','Could not open settings');}};
  prefs.querySelector('.cancel').onclick=()=>prefs.close();
  prefs.querySelector('.save').onclick=async()=>{try{const rule={};for(const field of prefs.querySelectorAll('[name]'))rule[field.name]=field.type==='checkbox'?field.checked:field.name.endsWith('Order')||field.name==='order'?field.value:Number(field.value);rule.priorities=[{window:rule.rankWindow,order:rule.order}];if(rule.secondWindow&&rule.secondWindow!==rule.rankWindow)rule.priorities.push({window:rule.secondWindow,order:rule.secondOrder});await api.saveSettings(rule);prefs.close();}catch{prefs.querySelector('.error').textContent=t('Не удалось сохранить','Could not save');}};
  confirm.setAttribute('aria-labelledby', 'ca-confirm-title');
  confirm.innerHTML = `<header><h2 id="ca-confirm-title">${t('Удалить из списка?','Remove from list?')}</h2></header><div class="confirm-copy"></div><div class="confirm-actions"><button class="no">${t('Отмена','Cancel')}</button><button class="danger">${t('Удалить','Remove')}</button></div>`;
  document.body.append(open, panel, confirm);
  for (const modal of [panel,prefs,confirm]) {
    let pressedOutside=false;
    const outside=event=>{const box=modal.getBoundingClientRect();return event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom;};
    modal.addEventListener('pointerdown',event=>{pressedOutside=event.target===modal&&outside(event);});
    modal.addEventListener('click',event=>{
      if(pressedOutside&&event.target===modal&&outside(event)) {
        modal.close();
        if(modal===confirm)removing=null;
      }
      pressedOutside=false;
    });
  }
  function placeButton() {
    const mini=[...document.querySelectorAll('[role="menuitem"],button')].find(item=>item!==open&&/^(Показать Mini|Show Mini)/i.test((item.textContent||'').trim()));
    if(mini){if(open.parentElement!==mini.parentElement||open.nextElementSibling!==mini)mini.parentElement.insertBefore(open,mini);open.hidden=false;open.setAttribute('role','menuitem');open.style.cssText='display:flex;align-items:center;gap:8px;width:100%;height:30px;border-radius:5px;padding:4px 8px;justify-content:flex-start';if(!open.querySelector('span')){const label=document.createElement('span');label.textContent=t('Аккаунты','Accounts');open.append(label);}}
    else{open.hidden=true;open.style.display='none';}
  }
  placeButton();
  let placementPending=false;
  const placementObserver=new MutationObserver(()=>{
    if(placementPending)return;
    placementPending=true;
    requestAnimationFrame(()=>{placementPending=false;if(!document.contains(open))document.body.append(open);placeButton();});
  });
  placementObserver.observe(document.body,{childList:true,subtree:true});
  const rows = panel.querySelector('.rows'), status = panel.querySelector('.status');
  let busy = false, removing = null;
  const dateFormat = new Intl.DateTimeFormat(en?'en-US':'ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const shortDateFormat = dateFormat;
  const quotaViews = [];
  function untilReset(seconds) {
    const minutes=Math.max(1,Math.ceil(seconds/60));
    const days=Math.floor(minutes/1440),hours=Math.floor((minutes%1440)/60),mins=minutes%60;
    if(days)return `${days} ${t('д','d')}${hours?` ${hours} ${t('ч','h')}`:''}`;
    if(hours)return `${hours} ${t('ч','h')}${mins?` ${mins} ${t('мин','min')}`:''}`;
    return `${mins} ${t('мин','min')}`;
  }
  function drawQuota(node, usage) {
    node.replaceChildren();
    if (!usage?.windows?.length) { const unknown=document.createElement('small');unknown.textContent=t('Лимиты ещё не проверены','Limits not checked yet');node.append(unknown);return; }
    for (const window of usage.windows) {
      const resetMs=window.resetsAt == null ? null : window.resetsAt*1000;
      const estimated=window.estimated || (resetMs!=null && usage.fetchedAt<resetMs && Date.now()>=resetMs);
      const remaining=estimated?100:window.remainingPercent;
      const duration=window.durationMins===300?t('5 ч','5 hr'):window.durationMins===10080?t('Неделя','Week'):window.durationMins?`${window.durationMins/60} ${t('ч','hr')}`:window.kind==='primary'?t('Основной','Primary'):t('Дополнительный','Secondary');
      const line=document.createElement('span');line.className='quota-line';
      if(remaining<=10)line.classList.add('quota-low');
      const reset=estimated?t('Сброс наступил; значение расчётное','Reset elapsed; estimated value'):resetMs==null?t('Время сброса неизвестно','Reset time unknown'):`${t('Сброс','Reset')} ${dateFormat.format(resetMs)} ${t('МСК','MSK')}`;
      line.textContent=`${duration} · ${estimated?'≈':''}${Math.round(remaining)}%`;
      line.title=`${reset}\n${t('Проверено','Checked')} ${dateFormat.format(usage.fetchedAt)} ${t('МСК','MSK')}`;
      node.append(line);
    }
    const primary=usage.windows.find(window=>window.durationMins===300||window.kind==='primary');
    const secondary=usage.windows.find(window=>window.durationMins===10080||window.kind==='secondary');
    const primaryRemaining=primary?.estimated || (primary?.resetsAt!=null && usage.fetchedAt<primary.resetsAt*1000 && Date.now()>=primary.resetsAt*1000) ? 100 : primary?.remainingPercent;
    const preferred=primaryRemaining>=100?secondary:primary;
    const next=[preferred,primary,secondary].find(window=>window?.resetsAt!=null&&window.resetsAt*1000>Date.now());
    if(next){
      const reset=document.createElement('span');reset.className='quota-reset';
      const label=next.durationMins===300?t('5 ч','5 hr'):next.durationMins===10080?t('нед.','week'):t('лимита','limit');
      reset.textContent=`${t('Сброс','Reset')} ${label} ${t('через','in')} ${untilReset(next.resetsAt-Date.now()/1000)}`;
      reset.title=`${t('Сброс','Reset')} ${shortDateFormat.format(next.resetsAt*1000)} ${t('МСК','MSK')}`;
      node.append(reset);
    }
    const resetElapsed=usage.windows.some(window=>window.estimated || (window.resetsAt!=null && usage.fetchedAt<window.resetsAt*1000 && Date.now()>=window.resetsAt*1000));
    const stillExhausted=usage.windows.some(window=>!window.estimated && !(window.resetsAt!=null && usage.fetchedAt<window.resetsAt*1000 && Date.now()>=window.resetsAt*1000) && window.remainingPercent<=0);
    if(usage.ordinaryUsageAllowed===false){
      const blocked=document.createElement('span');blocked.className='quota-blocked';
      blocked.textContent=resetElapsed&&!stillExhausted?t('Доступ не проверен','Access not checked'):t('Лимит исчерпан','Limit exhausted');
      blocked.title=resetElapsed&&!stillExhausted?t('После сброса нужен новый ответ сервера','A new server response is needed after reset'):`${t('По последнему ответу сервера доступ ограничен. Проверено','Access limited by last server response. Checked')} ${dateFormat.format(usage.fetchedAt)} ${t('МСК','MSK')}`;
      node.append(blocked);
    }
  }
  let countdown;
  panel.addEventListener('close',()=>clearInterval(countdown));
  function lock(value) {
    busy = value;
    for (const button of panel.querySelectorAll('button:not(.close)')) button.disabled = value;
  }
  async function run(action) {
    if (busy) return;
    lock(true);
    try { await action(); await refresh(); }
    catch { status.textContent = t('Операция не завершена. Текущий вход сохранён.','Operation failed. Current sign-in is preserved.'); }
    finally { lock(false); }
  }
  async function refresh() {
    const data = await api.list(); rows.replaceChildren(); quotaViews.length=0;
    count.textContent = String(data.accounts.length);
    count.setAttribute('aria-label', t('Всего аккаунтов','Total accounts') + ': ' + data.accounts.length);
    for (const account of data.accounts) {
      const [local, domain] = account.email.split(/@(?=[^@]+$)/);
      const masked = Array.from(local).slice(0, Math.min(2, Math.max(0, Array.from(local).length - 1))).join('')
        + '•••' + (domain ? '@' + domain : '');
      const row = document.createElement('div'); row.className = 'row';
      const choose = document.createElement('button'); choose.className = 'choose';
      const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.textContent = masked.slice(0, 2).toUpperCase();
      const identity = document.createElement('span'); identity.className = 'identity';
      const email = document.createElement('span'); email.className = 'email'; email.textContent = masked;
      const headline = document.createElement('span');
      headline.style.cssText = 'display:flex;align-items:center;gap:6px;min-width:0';
      const plan = document.createElement('span');
      const planLabels = new Map([
        ['free', 'Free'], ['plus', 'Plus'], ['pro', 'Pro'], ['go', 'Go'],
        ['team', 'Team'], ['business', 'Business'], ['enterprise', 'Enterprise'], ['edu', 'Edu']
      ]);
      plan.textContent = planLabels.get(account.planType?.toLowerCase()) ?? t('Тариф: —','Plan: —');
      if (Number.isFinite(account.subscriptionEndsAt) && account.planType?.toLowerCase() !== 'free') {
        const days = Math.max(0, Math.ceil((account.subscriptionEndsAt * 1000 - Date.now()) / 86400000));
        plan.textContent += ` · ${days} ${t('дн.', 'd')}`;
      }
      plan.style.cssText = 'flex:none;font-size:10px;padding:1px 5px;border-radius:4px;background:#ffffff12;color:#ccc';
      headline.append(email, plan);
      const quota=document.createElement('span');quota.className='quota';drawQuota(quota,account.usage);quotaViews.push({node:quota,usage:account.usage});
      identity.append(headline, quota); choose.append(avatar, identity);
      if (account.active) { const mark = document.createElement('span'); mark.className = 'mark'; mark.textContent = '✓';mark.title=t('Текущий аккаунт','Current account'); choose.append(mark); }
      choose.setAttribute('aria-label', account.active ? `${masked}, ${t('текущий аккаунт','current account')}` : `${t('Переключиться на','Switch to')} ${masked}`);
      choose.onclick = () => { if (!account.active) run(() => api.switch(account.id)); };
      const remove = document.createElement('button'); remove.className = 'remove'; remove.textContent = '×';
      remove.setAttribute('aria-label', `${t('Удалить','Remove')} ${masked} ${t('из списка','from list')}`);
      remove.onclick = () => {
        if (api.nativeRemovalConfirmation) { run(() => api.remove(account.id)); return; }
        removing = account.id;
        confirm.querySelector('.confirm-copy').textContent = en ? `Saved sign-in ${account.email} will be removed from this list. The OpenAI account${account.active ? ' and current sign-in' : ''} will remain.` : `Сохранённый вход ${account.email} будет удалён из списка. Сам аккаунт OpenAI${account.active ? ' и текущий вход' : ''} останутся.`;
        confirm.showModal(); confirm.querySelector('.no').focus();
      };
      if(api.exportAccount){const exportButton=document.createElement('button');exportButton.className='remove';exportButton.textContent='⇩';exportButton.title=t('Экспортировать зашифрованный JSON','Export encrypted JSON');exportButton.setAttribute('aria-label',exportButton.title);exportButton.onclick=()=>run(()=>api.exportAccount(account.id));row.append(choose,exportButton,remove);}else row.append(choose,remove);rows.append(row);
    }
    if (!data.accounts.length) { const empty = document.createElement('p'); empty.className = 'empty'; empty.textContent = t('Сохранённых аккаунтов пока нет.','No saved accounts yet.'); rows.append(empty); }
    status.textContent = data.message || '';
    lock(busy);
  }
  confirm.querySelector('.no').onclick = () => { removing = null; confirm.close(); };
  confirm.addEventListener('cancel', () => { removing = null; });
  confirm.querySelector('.danger').onclick = () => {
    const id = removing; removing = null; confirm.close();
    if (id) run(() => api.remove(id));
  };
  panel.querySelector('.close').onclick = () => panel.close();
  panel.querySelector('.add').onclick = () => run(() => api.add());
  panel.querySelector('.import').onclick = () => run(() => api.importAccount());
  open.onclick = () => {
    panel.showModal();
    clearInterval(countdown);
    countdown=setInterval(()=>{for(const {node,usage} of quotaViews)drawQuota(node,usage);},10000);
    refresh().catch(()=>{status.textContent=t('Не удалось прочитать список аккаунтов.','Could not load accounts.');});
  };
  api.onLimitsUpdated?.(()=>{if(panel.open&&!busy)refresh().catch(()=>{});});
})();
