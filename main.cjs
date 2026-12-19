'use strict';
const {app, BrowserWindow, ipcMain, dialog} = require('electron');
const {spawn} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const limits = require('./limits.cjs');
const {sortAccounts} = require('./account-order.cjs');
const autoSwap = require('./auto-swap.cjs');


module.exports.install = function ({getConnection, python = 'python', home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')}) {
  if (global.__codexAccountManagerV2) return;
  global.__codexAccountManagerV2 = true;
  const root = path.join(home, 'account-manager-v2');
  // Python runs as an OS process and cannot read virtual files inside app.asar.
  const helpers = path.join(process.resourcesPath, 'account-manager-v2');
  const common = {auth:path.join(home,'auth.json'),vault:path.join(root,'accounts.dpapi'),recovery:path.join(root,'recovery.dpapi')};
  let busy = false;
  let autoSaveRestored=false;
  let transitionPending=false;
  let refreshing = null, fullPending=false, quitting=false;
  const settingsPath=path.join(root,'auto-swap.json');
  const readSettings=async()=>autoSwap.settings(await fs.readFile(settingsPath,'utf8').then(JSON.parse).catch(()=>({})));

  let verifiedCurrent=null,fastBusy=false,nextFastAt=0,fastFailures=0;
  let activeSnapshot=null,lastSavedAt=0,lastSavedValue='',lastCandidatesAt=0,lastDecisionAt=0;
  let directUntil=0;
  async function readActiveQuota(connection,current) {
    if(Date.now()>=directUntil){
      try {
        const response=await bounded(connection.sendAppServerRequest('account/rateLimits/read',{excludeResetCreditDetails:true}));
        const usage=limits.snapshot(response,current.accountId);
        if(usage)return usage;
      } catch {directUntil=Date.now()+15*60*1000;}
    }
    const result=await vault('active_usage');
    if(result.current?.id!==current.id)throw new Error('Active login changed');
    return result.usage;
  }
  const errorKind=error=>error?.message==='quota-timeout'?'timeout':Number.isInteger(error?.code)?`rpc-${error.code}`:error?.code==='ETIMEDOUT'?'network-timeout':'request-failed';
  const bounded=(promise,ms=8000)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('quota-timeout')),ms);
    Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
  async function fastActiveRefresh() {
    if(fastBusy||refreshing||busy||Date.now()<nextFastAt)return;
    fastBusy=true;
    let stage='settings';const startedAt=Date.now();
    try {
      const rule=await readSettings();if(!rule.enabled)return;
      stage='connection';
      const connection=getConnection();
      if(!verifiedCurrent){
        stage='identity';
        const stored=await vault('current');
        const account=await bounded(connection.sendAppServerRequest('account/read',{refreshToken:false}));
        if(!stored.current||account?.account?.email?.toLowerCase()!==stored.current.email.toLowerCase())throw new Error('account-not-ready');
        verifiedCurrent=stored.current;
      }
      stage='quota-read';
      const usage=await readActiveQuota(connection,verifiedCurrent);
      if(!usage)throw new Error('Missing quota');
      stage='cache-write';
      activeSnapshot={id:verifiedCurrent.id,usage};
      const signature=JSON.stringify({...usage,fetchedAt:0});
      if(signature!==lastSavedValue||Date.now()-lastSavedAt>=60000){
        await vault('usage',{id:verifiedCurrent.id,usage});
        lastSavedValue=signature;lastSavedAt=Date.now();
      }
      fastFailures=0;nextFastAt=0;
      await fs.writeFile(path.join(root,'active-poll-status.json'),JSON.stringify({checkedAt:Date.now(),ok:true,windows:limits.project(usage).windows}));
      for(const window of BrowserWindow.getAllWindows())try{window.webContents.send('ca2:limitsUpdated');}catch{}
      const projected=limits.project(usage);
      if(projected.windows.some(w=>w.durationMins===rule.triggerWindow&&!w.estimated&&w.remainingPercent<=rule.threshold)) {
        // Refresh candidates only when the active threshold is reached.
        if(Date.now()-lastDecisionAt>=30000){lastDecisionAt=Date.now();fastBusy=false;await refreshLimitsInBackground();}
      }
    } catch(error) {fastFailures++;verifiedCurrent=null;nextFastAt=Date.now()+Math.min(60000,5000*2**Math.min(fastFailures,4));
      await fs.mkdir(root,{recursive:true});
      await fs.writeFile(path.join(root,'active-poll-status.json'),JSON.stringify({checkedAt:Date.now(),ok:false,stage,errorKind:errorKind(error),durationMs:Date.now()-startedAt,failures:fastFailures,retryAt:nextFastAt}));
    }
    finally {
      fastBusy=false;
      if(fullPending&&!quitting){fullPending=false;void refreshLimitsInBackground().catch(()=>{});}
    }
  }
  function trusted(event) {
    if (event.senderFrame !== event.sender.mainFrame) return false;
    try {const u = new URL(event.senderFrame.url);return u.protocol === 'app:' && u.host === '-' && u.pathname === '/index.html';}
    catch {return false;}
  }
  async function vault(action, params={}) {
    return new Promise((resolve,reject) => {
      const child=spawn(python,['-X','utf8',path.join(helpers,'vault.py')],{windowsHide:true,stdio:['pipe','pipe','ignore']});
      let output=''; const timeout=setTimeout(()=>{child.kill();reject(new Error('Vault timeout'));},action==='active_usage'?20000:45000);
      child.stdout.on('data',data=>{output+=data;if(output.length>1024*1024){child.kill();reject(new Error('Vault response too large'));}});
      child.on('error',()=>{clearTimeout(timeout);reject(new Error('Cannot start vault'));});
      child.on('close',code=>{clearTimeout(timeout);try {const result=JSON.parse(output);if(code!==0||result.error)throw new Error();resolve(result);}catch{reject(new Error('Cannot access account vault'));}});
      child.stdin.on('error',()=>{});
      child.stdin.end(JSON.stringify({...common,...params,action}));
    });
  }
  const handle=(name,fn)=>ipcMain.handle('ca2:'+name,async(event,...args)=>{
    if(!trusted(event))throw new Error('Untrusted account manager caller');
    if(busy)throw new Error('Account operation in progress');
    busy=true;
    try{return await fn(event,...args);}finally{busy=false;}
  });
  async function refreshLimitsInBackground() {
    if (refreshing || quitting) return refreshing;
    if (fastBusy) {fullPending=true;return;}
    if (busy) {setTimeout(()=>refreshLimitsInBackground().catch(()=>{}),1000);return;}
    refreshing = (async () => {
      try {
        const connection = getConnection();
        const before = await vault('current');
        const account = await bounded(connection.sendAppServerRequest('account/read',{refreshToken:false}));
        if (before.current && account?.account?.type === 'chatgpt' &&
            account.account.email.toLowerCase() === before.current.email.toLowerCase()) {
          verifiedCurrent=before.current;
          const usage=await readActiveQuota(connection,before.current);
          if(usage){activeSnapshot={id:before.current.id,usage};await vault('usage',{id:before.current.id,usage});}
        }
      } catch { /* An offline host keeps the last snapshot. */ }

      if(Date.now()-lastCandidatesAt>=15*60*1000){
        try { const result=await vault('refresh_usage');if(result.updated>0)lastCandidatesAt=Date.now(); } catch { /* Retry on the next decision. */ }
      }
      for (const window of BrowserWindow.getAllWindows()) {
        try {
          if (new URL(window.webContents.getURL()).protocol === 'app:')
            window.webContents.send('ca2:limitsUpdated');
        } catch { /* Ignore windows that are navigating or closing. */ }
      }
      if (!busy) {
        const data=await vault('list');
        for(const account of data.accounts)account.usage=limits.project(account.active&&activeSnapshot?.id===account.id?activeSnapshot.usage:account.usage);
        const rule=await readSettings();
        const id=autoSwap.choose(data.accounts,rule);
        const active=data.accounts.find(account=>account.active);
        await fs.writeFile(path.join(root,'auto-swap-status.json'),JSON.stringify({checkedAt:Date.now(),reason:!rule.enabled?'disabled':id?'candidate-found':'threshold-not-reached-or-no-eligible-account',activeFetchedAt:active?.usage?.fetchedAt,windows:active?.usage?.windows}));
        const window=BrowserWindow.getAllWindows()[0];
        if(id&&window){busy=true;try{await restart({sender:window.webContents},'switch',id,true);}finally{busy=false;}}
      }
    })();
    try { await refreshing; } finally { refreshing = null; }
  }
  const firstRefresh = setTimeout(() => { void refreshLimitsInBackground().catch(()=>{}); }, 3000);
  const refreshTimer = setInterval(() => { void refreshLimitsInBackground().catch(()=>{}); }, 15 * 60 * 1000);
  const activeTimer=setInterval(()=>{void fastActiveRefresh().catch(()=>{});},5000);
  app.on('before-quit', () => { quitting=true; });
  app.on('will-quit', () => { clearTimeout(firstRefresh);clearInterval(refreshTimer);clearInterval(activeTimer); });
  async function restart(event, action, id, automatic=false) {
    if(transitionPending)return {restarting:true};
    if(action==='switch'&&(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)))throw new Error('Invalid request');
    const remember=true;
    // Account refresh is managed by Core. Snapshotting happens only AFTER all captured
    // processes exit, so their last refresh cannot overwrite the saved credentials.
    const connection=getConnection();
    const loaded=automatic?{data:[]}:await connection.sendAppServerRequest('thread/loaded/list',{});
    if(loaded?.data?.length) {
      if(automatic)return;
      const response=await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender),{
        type:'warning',title:'Перезапустить Codex?',message:'Codex будет перезапущен для смены аккаунта.',
        detail:'Завершите текущие задачи перед продолжением. Доступность чатов зависит от выбранного аккаунта.',
        buttons:['Отмена','Продолжить'],defaultId:0,cancelId:0});
      if(response.response!==1)return;
    }
    const account=await bounded(connection.sendAppServerRequest('account/read',{refreshToken:false}));
    const stored=await vault('current');
    if(account?.account?.type==='chatgpt'){
      if(!stored.current||stored.current.email.toLowerCase()!==account.account.email.toLowerCase())throw new Error('Stored login does not match the running app');
    }else if(stored.current)throw new Error('Authentication store is not synchronized');
    // Reject secure/alternative stores: an auth.json snapshot could be obsolete.
    const config=await fs.readFile(path.join(home,'config.toml'),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
    if(/^\s*cli_auth_credentials_store\s*=\s*"(?:keyring|auto|ephemeral)"/m.test(config)||/^\s*secret_auth_storage\s*=\s*true/m.test(config))
      throw new Error('This authentication store requires a dedicated adapter');
    if(action==='switch'){
      const list=await vault('list');if(!list.accounts.some(row=>row.id===id))throw new Error('Saved account missing');
    }

    const requestRoot=path.join(root,'transitions',crypto.randomUUID());
    await fs.mkdir(requestRoot,{recursive:true});
    const requestPath=path.join(requestRoot,'request.json');
    await fs.writeFile(requestPath,JSON.stringify({...common,action,id,remember,automatic,parentPid:process.pid,executable:process.execPath,args:process.argv.slice(1).filter(arg=>!arg.startsWith('--ca2-'))}),{flag:'wx'});
    const worker=spawn(python,['-X','utf8',path.join(helpers,'worker.py'),requestPath],{windowsHide:true,detached:true,stdio:'ignore'});
    let failed=false;worker.once('error',()=>{failed=true;});worker.unref();
    let ready=false;
    for(let i=0;i<100&&!failed;i++){
      try{await fs.access(path.join(requestRoot,'ready'));ready=true;break;}catch{}
      try{
        const result=JSON.parse(await fs.readFile(path.join(requestRoot,'result.json'),'utf8'));
        if(result.stage==='preflight')throw new Error(`Restart helper preflight: ${result.errorKind||'failed'}`);
      }catch(error){if(error.code!=='ENOENT')throw error;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(!ready)throw new Error('Restart helper could not verify the process tree');
    transitionPending=true;
    if(!automatic)setTimeout(()=>{transitionPending=false;quitting=false;},65000);
    // app.quit honors normal before-quit cancellation. The worker changes nothing
    // if the app remains open, including when a task prevents shutdown.
    setTimeout(()=>automatic?app.exit(0):app.quit(),150);
    return {restarting:true};
  }
  handle('list',async()=>{
    if(!autoSaveRestored){await vault('remember',{remember:true});autoSaveRestored=true;}
    const data = await vault('list');
    for (const account of data.accounts) account.usage = limits.project(account.active&&activeSnapshot?.id===account.id?activeSnapshot.usage:account.usage);
    data.accounts = sortAccounts(data.accounts);
    return data;
  });
  handle('settings',async()=>readSettings());
  handle('saveSettings',async(_event,value)=>{
    const rule=autoSwap.settings(value);await fs.mkdir(root,{recursive:true});
    await fs.writeFile(settingsPath,JSON.stringify(rule));return rule;
  });
  handle('remove',async(event,id)=>{
    if(typeof id!=='string')throw new Error('Invalid account');
    const list=await vault('list'),account=list.accounts.find(row=>row.id===id);
    if(!account)return;
    const confirmation=await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender),{
      type:'question',title:'Удалить из списка?',message:`Удалить сохранённый вход ${account.email}?`,
      detail:'Аккаунт OpenAI и текущий вход останутся. Для повторного добавления потребуется авторизация.',
      buttons:['Отмена','Удалить'],defaultId:0,cancelId:0});
    if(confirmation.response===1)await vault('remove',{id});
  });
  handle('export',async(event,id)=>{
    if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new Error('Invalid account');
    const saved=await vault('list');
    if(!saved.accounts.some(account=>account.id===id))throw new Error('Saved account missing');
    const result=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender),{
      title:'Экспортировать аккаунт',defaultPath:'codex-account.json',
      filters:[{name:'JSON',extensions:['json']}],showOverwriteConfirmation:true});
    if(result.canceled||!result.filePath)return {canceled:true};
    return vault('export_account',{id,path:result.filePath});
  });
  handle('import',async(event)=>{
    const result=await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender),{
      title:'Импортировать аккаунт',properties:['openFile'],
      filters:[{name:'JSON',extensions:['json']}]});
    if(result.canceled||!result.filePaths?.[0])return {canceled:true};
    return vault('import_account',{path:result.filePaths[0]});
  });
  handle('switch',(event,id)=>restart(event,'switch',id));
  handle('add',event=>restart(event,'add',null));
  handle('recover',event=>restart(event,'recover',null));
  const attach=window=>{
    const inject=async()=>{
      let u;try{u=new URL(window.webContents.getURL());}catch{return;}
      if(u.protocol!=='app:'||u.host!=='-'||u.pathname!=='/index.html')return;
      await window.webContents.executeJavaScript(await fs.readFile(path.join(__dirname,'panel.js'),'utf8'));
    };
    window.webContents.on('did-finish-load',()=>inject().catch(()=>{}));
    if(!window.webContents.isLoading())inject().catch(()=>{});
  };
  app.on('browser-window-created',(_event,window)=>attach(window));
  for(const window of BrowserWindow.getAllWindows())attach(window);
};
