(() => {
  const rows = [
    {id:'m1', subject:'Quarterly update', recipients:['sam@example.com'], createdAt:'2026-12-14T15:00:00Z', sentAt:'2026-12-14T15:01:00Z', firstOpenAt:'2026-12-14T17:30:00Z', lastOpenAt:'2026-12-15T14:00:00Z', openCount:3, clickCount:0},
    {id:'m2', subject:'Proposal draft', recipients:['pat@example.com'], createdAt:'2026-12-13T14:00:00Z', sentAt:'2026-12-13T14:02:00Z', firstOpenAt:'2026-12-13T16:00:00Z', lastOpenAt:'2026-12-14T13:00:00Z', openCount:2, clickCount:2},
    {id:'m3', subject:'Hello there', recipients:['lee@example.com'], createdAt:'2026-12-15T13:00:00Z', sentAt:'2026-12-15T13:01:00Z', firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m4', subject:'Old note', recipients:['kim@example.com'], createdAt:'2026-12-15T12:00:00Z', sentAt:null, firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m5', subject:'Future announcement', recipients:['sam@example.com'], createdAt:new Date(Date.now()-86400000).toISOString(), sentAt:new Date(Date.now()+2*86400000).toISOString(), firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m6', subject:'', recipients:['sam@example.com'], createdAt:'2026-12-15T14:00:00Z', sentAt:'2026-12-15T14:00:00Z', firstOpenAt:'2026-12-15T15:00:00Z', lastOpenAt:'2026-12-15T15:00:00Z', openCount:1, clickCount:0},
    {id:'m7', subject:'Weekly report', recipients:['sam@example.com'], createdAt:'2026-12-01T15:00:00Z', sentAt:'2026-12-01T15:00:00Z', firstOpenAt:'2026-12-02T15:00:00Z', lastOpenAt:'2026-12-02T15:00:00Z', openCount:5, clickCount:0},
    {id:'m8', subject:'Sync', recipients:['alex@example.com'], createdAt:'2026-12-10T15:00:00Z', sentAt:'2026-12-10T15:00:00Z', firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m9', subject:'Sync', recipients:['alex@example.com'], createdAt:'2026-12-12T15:00:00Z', sentAt:'2026-12-12T15:00:00Z', firstOpenAt:'2026-12-13T15:00:00Z', lastOpenAt:'2026-12-13T15:00:00Z', openCount:4, clickCount:0},
    {id:'m10', subject:'Hello there', recipients:['lee@example.com'], createdAt:'2026-12-15T17:00:00Z', sentAt:null, firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m11', subject:'', recipients:['aryan.cs.app@gmail.com'], createdAt:'2026-12-16T00:15:00Z', sentAt:'2026-12-16T00:15:00Z', firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0},
    {id:'m12', subject:'', recipients:['sam@example.com'], createdAt:'2026-12-15T13:00:00Z', sentAt:null, firstOpenAt:null, lastOpenAt:null, openCount:0, clickCount:0}
  ];
  const settings = {globalTrackingEnabled:true, linkTrackingEnabled:true, reminder24Enabled:true, reminder48Enabled:true, reminder72Enabled:true, autoTrackEnabled:true, timezone:'America/New_York', locale:'en-US'};
  window.__mvRows = rows;
  window.__mvServiceSentCalls = [];
  window.__mvListeners = [];
  window.chrome = {
    runtime: {
      id: 'fixture-ext-id',
      getURL: (p) => 'chrome-extension://fixture/' + (p || ''),
      getManifest: () => ({version: '0.1.0'}),
      sendMessage: async (msg) => {
        const type = msg && msg.type;
        switch (type) {
          case 'SERVICE_LIST': return {ok:true, data:{rows}};
          case 'SERVICE_DETAIL': {
            const base = rows.find(r => r.id === msg.id) || rows[0];
            return {ok:true, data:{...base, clicks:[], links:[], timeline:[{type:'created', at:base.createdAt}, ...(base.sentAt ? [{type:'sent', at:base.sentAt}] : [])]}};
          }
          case 'SERVICE_GET_SETTINGS': return {ok:true, data:{...settings}};
          case 'SERVICE_UPDATE_SETTINGS': Object.assign(settings, msg.settings || {}); return {ok:true, data:{...settings}};
          case 'SERVICE_SENT': window.__mvServiceSentCalls.push(msg); return {ok:true, data:{id: msg.id, sentAt: rows.find(r => r.id === msg.id)?.sentAt || null, rfcMessageId: msg.rfcMessageId || null}};
          default: return {ok:true, data:{}};
        }
      },
      onMessage: {addListener: (fn) => { window.__mvListeners.push(fn); }}
    },
    storage: {local: {
      get: async () => ({}),
      set: async () => {},
      remove: async () => {}
    }}
  };
})();
