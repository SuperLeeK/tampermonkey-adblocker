// ==UserScript==
// @name         Dynamic Ad Blocker
// @namespace    ADBlocker
// @version      202612101334
// @description  Hides ads dynamically based on selectors from a GitHub Gist URL.
// @author       Zero
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_openInTab
// @grant        GM_webRequest
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        unsafeWindow
// @run-at       document-start
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/widgets/button.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/widgets/toast.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/libs/useGist.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/libs/useKeyPress.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/libs/utils.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/libs/bindUniversalButton.js
// @require      https://raw.githubusercontent.com/SuperLeeK/web-javascript-lib/refs/heads/main/libs/useDownload.js
// @connect      api.github.com
// @connect      *
// @updateURL    https://github.com/SuperLeeK/tampermonkey-adblocker/raw/refs/heads/main/adblocker.user.js
// @downloadURL  https://github.com/SuperLeeK/tampermonkey-adblocker/raw/refs/heads/main/adblocker.user.js
// @exclude      https://github.com/*
// @exclude      https://vscode.dev/*
// @exclude      https://*google*
// @exclude      https://*github*
// ==/UserScript==

// web-javascript-lib 일부를 페이지 전역 WJL로 넘긴다.
// GM API는 샌드박스 클로저 안에 남기고, Firefox 샌드박스에서는 exportFunction/cloneInto로 페이지에서 호출되게 한다.

// 라이브러리 레지스트리. 셋은 같은 객체다.
// bindUniversalButton.bound === bindUniversalButtonAsync.bound === window.WJLBound
// @require 캐시가 옛 파일이면 이 속성이 없다. typeof 로만 확인하고 없으면 건너뛴다.
function readBinderRegistry() {
  function asRegistry(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (typeof value.nodeType === 'number') return null;
    return value;
  }
  const apiReady = (typeof bindUniversalButton === 'function') || (typeof bindUniversalButtonAsync === 'function');
  if (!apiReady) return null;
  try {
    if (typeof bindUniversalButton === 'function') {
      const found = asRegistry(bindUniversalButton.bound);
      if (found) return found;
    }
  } catch (e) {}
  try {
    if (typeof bindUniversalButtonAsync === 'function') {
      const found = asRegistry(bindUniversalButtonAsync.bound);
      if (found) return found;
    }
  } catch (e) {}
  try {
    if (typeof window !== 'undefined') {
      const found = asRegistry(window.WJLBound);
      if (found) return found;
    }
  } catch (e) {}
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
      const found = asRegistry(unsafeWindow.WJLBound);
      if (found) return found;
    }
  } catch (e) {}
  return null;
}

function installPageWJL() {
  if (window.__adblock_wjlInstalled) return;
  window.__adblock_wjlInstalled = true;

  let pageWin = window;
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow) pageWin = unsafeWindow;
  } catch (e) {}

  let crossRealm = false;
  if (pageWin !== window) {
    try {
      crossRealm = pageWin.Array !== Array;
    } catch (e) {
      crossRealm = true;
    }
  }

  const boundFnCache = new WeakMap();

  function warnExists(path) {
    console.warn('[Dynamic Ad Blocker] ' + path + ' already exists; leaving it in place.');
  }

  function warnAssign(path, err) {
    console.warn('[Dynamic Ad Blocker] Could not assign ' + path, err);
  }

  function isNode(value) {
    try {
      return typeof Node !== 'undefined' && value instanceof Node;
    } catch (e) {
      return false;
    }
  }

  function isEvent(value) {
    try {
      return typeof Event !== 'undefined' && value instanceof Event;
    } catch (e) {
      return false;
    }
  }

  function isHostObject(value) {
    if (!value || (typeof value !== 'object' && typeof value !== 'function')) return false;
    if (isNode(value) || isEvent(value)) return true;
    try {
      if (typeof Window !== 'undefined' && value instanceof Window) return true;
    } catch (e) {}
    let tag = '';
    try { tag = Object.prototype.toString.call(value); } catch (e) { return false; }
    return tag === '[object Window]' || tag === '[object Document]' || tag === '[object HTMLDocument]';
  }

  function isPromise(value) {
    return !!value && typeof value === 'object' && typeof value.then === 'function';
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (isHostObject(value) || isPromise(value)) return false;
    let proto;
    try { proto = Object.getPrototypeOf(value); } catch (e) { return false; }
    return proto === Object.prototype || proto === null;
  }

  function writable(obj) {
    if (!crossRealm || obj == null) return obj;
    try {
      if (obj.wrappedJSObject && obj.wrappedJSObject !== obj) return obj.wrappedJSObject;
    } catch (e) {}
    return obj;
  }

  function toPlainData(value, seen) {
    if (value == null) return value;
    const t = typeof value;
    if (t === 'function') return undefined;
    if (t !== 'object') return value;
    if (isHostObject(value)) return undefined;
    seen = seen || new WeakSet();
    if (seen.has(value)) return null;
    try { seen.add(value); } catch (e) {}
    let isError = false;
    try { isError = value instanceof Error; } catch (e) {}
    if (isError) {
      return { name: String(value.name || 'Error'), message: String(value.message || '') };
    }
    if (Array.isArray(value)) return value.map((item) => toPlainData(item, seen));
    if (!isPlainObject(value)) {
      try { return String((value && (value.message || value.error)) || value); } catch (e) { return null; }
    }
    const out = {};
    Object.keys(value).forEach((key) => {
      const plain = toPlainData(value[key], seen);
      if (plain !== undefined) out[key] = plain;
    });
    return out;
  }

  function toPageArg(arg) {
    if (!crossRealm || arg == null) return arg;
    const t = typeof arg;
    if (t === 'function' || t !== 'object') return arg;
    if (isHostObject(arg)) {
      try { if (arg.wrappedJSObject) return arg.wrappedJSObject; } catch (e) {}
      return arg;
    }
    try {
      if (arg.wrappedJSObject && arg.wrappedJSObject !== arg) return arg.wrappedJSObject;
    } catch (e) {}
    if (typeof cloneInto === 'function') {
      try { return cloneInto(toPlainData(arg), pageWin); } catch (e) {}
    }
    return arg;
  }

  function wrapPageFn(pageFn) {
    if (typeof pageFn !== 'function' || !crossRealm) return pageFn;
    return function forwarded(...args) {
      const pageArgs = args.map(toPageArg);
      try {
        return pageFn.apply(pageWin, pageArgs);
      } catch (err) {
        try {
          const raw = pageFn.wrappedJSObject;
          if (typeof raw === 'function' && raw !== pageFn) return raw.apply(pageWin, pageArgs);
        } catch (e) {}
        throw err;
      }
    };
  }

  function toSandboxValue(arg, depth, seen) {
    if (!crossRealm || arg == null) return arg;
    const t = typeof arg;
    if (t === 'function') return wrapPageFn(arg);
    if (t !== 'object') return arg;
    if (isHostObject(arg)) return arg;
    if ((depth || 0) > 8) return arg;
    seen = seen || new WeakSet();
    let raw = arg;
    try {
      if (arg.wrappedJSObject && arg.wrappedJSObject !== arg) raw = arg.wrappedJSObject;
    } catch (e) {}
    if (raw !== arg) return toSandboxValue(raw, (depth || 0) + 1, seen);
    if (seen.has(arg)) return undefined;
    try { seen.add(arg); } catch (e) {}
    if (isPromise(arg)) return arg;
    if (Array.isArray(arg)) return arg.map((item) => toSandboxValue(item, (depth || 0) + 1, seen));
    if (!isPlainObject(arg)) return arg;
    const out = {};
    Object.keys(arg).forEach((key) => {
      try { out[key] = toSandboxValue(arg[key], (depth || 0) + 1, seen); } catch (e) {}
    });
    return out;
  }

  function toSandboxList(args) {
    const out = [];
    for (let i = 0; i < args.length; i++) out.push(toSandboxValue(args[i], 0));
    return out;
  }

  function bridgeFunction(fn, name) {
    const bridged = function (...args) {
      const result = fn.apply(undefined, toSandboxList(args));
      return toPageValue(result);
    };
    if (name) {
      try { Object.defineProperty(bridged, 'name', { value: name }); } catch (e) {}
    }
    return bridged;
  }

  function bridgePromise(promise) {
    const executor = function (resolve, reject) {
      promise.then(
        function (value) {
          try { resolve(toPageValue(value)); } catch (e) { resolve(undefined); }
        },
        function (err) {
          let message = 'Error';
          try { message = String((err && (err.message || err.error)) || err); } catch (e) {}
          try {
            if (pageWin.Error) reject(new pageWin.Error(message));
            else reject(message);
          } catch (e) {
            reject(message);
          }
        }
      );
    };
    let executorFn = executor;
    if (typeof exportFunction === 'function') {
      try { executorFn = exportFunction(executor, pageWin); } catch (e) {}
    }
    try {
      return new pageWin.Promise(executorFn);
    } catch (e) {
      return promise;
    }
  }

  function toPageValue(value, seen) {
    if (!crossRealm || value == null) return value;
    const t = typeof value;
    if (t === 'function') {
      const bridged = bridgeFunction(value);
      if (typeof exportFunction === 'function') {
        try { return exportFunction(bridged, pageWin); } catch (e) {}
      }
      return bridged;
    }
    if (t !== 'object') return value;
    if (isHostObject(value)) {
      try { if (value.wrappedJSObject) return value.wrappedJSObject; } catch (e) {}
      return value;
    }
    if (isPromise(value)) return bridgePromise(value);
    seen = seen || new WeakSet();
    if (seen.has(value)) return undefined;
    try { seen.add(value); } catch (e) {}

    if (Array.isArray(value)) {
      const mapped = value.map((item) => toPageValue(item, seen));
      const dataOnly = mapped.every((item) => item == null || (typeof item !== 'object' && typeof item !== 'function'));
      if (dataOnly && typeof cloneInto === 'function') {
        try { return cloneInto(mapped, pageWin); } catch (e) {}
      }
      try {
        const Ctor = pageWin.Array || Array;
        const arr = new Ctor();
        mapped.forEach((item) => arr.push(item));
        return arr;
      } catch (e) {
        return mapped;
      }
    }

    const funcKeys = [];
    const liveKeys = [];
    const plain = {};
    Object.keys(value).forEach((key) => {
      const child = value[key];
      if (typeof child === 'function') funcKeys.push(key);
      else if (isHostObject(child) || isPromise(child)) liveKeys.push(key);
      else {
        const data = toPlainData(child, seen);
        if (data !== undefined) plain[key] = data;
      }
    });

    let obj = plain;
    if (typeof cloneInto === 'function') {
      try { obj = cloneInto(plain, pageWin); } catch (e) { obj = {}; }
    } else if (typeof createObjectIn === 'function') {
      try {
        obj = createObjectIn(pageWin);
        Object.keys(plain).forEach((key) => { obj[key] = plain[key]; });
      } catch (e) {}
    }
    liveKeys.forEach((key) => {
      try {
        const child = value[key];
        if (isPromise(child)) {
          obj[key] = bridgePromise(child);
          return;
        }
        let node = child;
        try { if (child && child.wrappedJSObject) node = child.wrappedJSObject; } catch (e) {}
        obj[key] = node;
      } catch (e) {}
    });
    funcKeys.forEach((key) => {
      const bridged = bridgeFunction(value[key].bind(value), key);
      if (typeof exportFunction === 'function') {
        try { exportFunction(bridged, obj, { defineAs: key }); return; } catch (e) {}
      }
      try { obj[key] = bridged; } catch (e) {}
    });
    return obj;
  }

  function hasKey(obj, key) {
    if (obj == null) return false;
    const dest = writable(obj);
    try {
      return Object.prototype.hasOwnProperty.call(dest, key) && typeof dest[key] !== 'undefined';
    } catch (e) {
      return true;
    }
  }

  function createBlank() {
    if (crossRealm && typeof cloneInto === 'function') {
      try { return cloneInto({}, pageWin); } catch (e) {}
    }
    if (crossRealm && typeof createObjectIn === 'function') {
      try { return createObjectIn(pageWin); } catch (e) {}
    }
    return {};
  }

  function publishFunction(target, key, fn, path) {
    if (typeof fn !== 'function') return false;
    if (hasKey(target, key)) {
      warnExists(path);
      return false;
    }
    const bridged = bridgeFunction(fn, key);
    const dest = writable(target);
    if (crossRealm && typeof exportFunction === 'function') {
      try {
        exportFunction(bridged, dest, { defineAs: key });
        return true;
      } catch (e) {}
    }
    try {
      dest[key] = bridged;
      return true;
    } catch (e) {
      warnAssign(path, e);
      return false;
    }
  }

  function publishRaw(target, key, value, path) {
    if (hasKey(target, key)) {
      warnExists(path);
      return false;
    }
    const dest = writable(target);
    try {
      dest[key] = value;
      return true;
    } catch (e) {
      warnAssign(path, e);
      return false;
    }
  }

  function publishLiveView(target, owner, key, path) {
    if (hasKey(target, key)) {
      warnExists(path);
      return false;
    }
    const dest = writable(target);
    const getter = function () {
      const current = owner[key];
      return crossRealm ? toPageValue(current) : current;
    };
    const setter = function (next) {
      const incoming = toSandboxValue(next, 0);
      if (incoming && typeof incoming === 'object') owner[key] = incoming;
    };
    try {
      const define = (crossRealm && pageWin.Object && pageWin.Object.defineProperty)
        ? pageWin.Object.defineProperty
        : Object.defineProperty;
      const get = (crossRealm && typeof exportFunction === 'function') ? exportFunction(getter, pageWin) : getter;
      const set = (crossRealm && typeof exportFunction === 'function') ? exportFunction(setter, pageWin) : setter;
      define(dest, key, { configurable: true, enumerable: true, get: get, set: set });
      return true;
    } catch (e) {
      try {
        dest[key] = crossRealm ? toPageValue(owner[key]) : owner[key];
        return true;
      } catch (err) {
        warnAssign(path, err);
        return false;
      }
    }
  }

  function readExisting() {
    try {
      return (crossRealm ? writable(pageWin) : pageWin).WJL;
    } catch (e) {
      return undefined;
    }
  }

  function writeWJL(value) {
    try {
      const dest = crossRealm ? writable(pageWin) : pageWin;
      dest.WJL = value;
      return true;
    } catch (e) {
      warnAssign('window.WJL', e);
      return false;
    }
  }

  function removePageLeak(name, expected) {
    if (!expected) return;
    try {
      const dest = crossRealm ? writable(pageWin) : pageWin;
      if (dest[name] === expected) delete dest[name];
    } catch (e) {}
  }

  let publishedBinder = false;

  try {
    const existing = readExisting();
    if (existing != null && typeof existing !== 'object') {
      console.warn('[Dynamic Ad Blocker] window.WJL already exists and is not an object. WJL export skipped.');
      return;
    }

    const created = existing == null;
    const ns = created ? createBlank() : writable(existing);
    let added = 0;

    function addFn(name, fn) {
      if (typeof fn !== 'function') return;
      if (publishFunction(ns, name, fn, 'WJL.' + name)) {
        added++;
        if (name === 'bindUniversalButton' || name === 'bindUniversalButtonAsync') publishedBinder = true;
      }
    }

    addFn('cssToObject', typeof cssToObject === 'function' ? cssToObject : null);
    addFn('objectToCss', typeof objectToCss === 'function' ? objectToCss : null);
    addFn('queryStringToObject', typeof queryStringToObject === 'function' ? queryStringToObject : null);
    addFn('objectToQueryString', typeof objectToQueryString === 'function' ? objectToQueryString : null);
    addFn('waitFor', typeof waitFor === 'function' ? waitFor : null);
    addFn('waitForSeconds', typeof waitForSeconds === 'function' ? waitForSeconds : null);
    addFn('waitForSelector', typeof waitForSelector === 'function' ? waitForSelector : null);
    addFn('findElement', typeof findElement === 'function' ? findElement : null);
    addFn('findElements', typeof findElements === 'function' ? findElements : null);
    addFn('findElementByTextContent', typeof findElementByTextContent === 'function' ? findElementByTextContent : null);
    addFn('findElementsByTextContent', typeof findElementsByTextContent === 'function' ? findElementsByTextContent : null);
    addFn('findElementByProperty', typeof findElementByProperty === 'function' ? findElementByProperty : null);
    addFn('findElementsByProperty', typeof findElementsByProperty === 'function' ? findElementsByProperty : null);
    addFn('triggerToElement', typeof triggerToElement === 'function' ? triggerToElement : null);
    addFn('clickToElement', typeof clickToElement === 'function' ? clickToElement : null);
    addFn('useKeyPress', typeof useKeyPress === 'function' ? useKeyPress : null);
    addFn('useKeysPress', typeof useKeysPress === 'function' ? useKeysPress : null);
    addFn('useGetKeyPress', typeof useGetKeyPress === 'function' ? useGetKeyPress : null);
    addFn('useGetKeysPress', typeof useGetKeysPress === 'function' ? useGetKeysPress : null);
    addFn('bindUniversalButton', typeof bindUniversalButton === 'function' ? bindUniversalButton : null);
    addFn('bindUniversalButtonAsync', typeof bindUniversalButtonAsync === 'function' ? bindUniversalButtonAsync : null);
    if (readBinderRegistry()) publishLiveBound(ns);

    function addApi(name, source) {
      if (!source || typeof source !== 'object') return;
      if (hasKey(ns, name)) {
        warnExists('WJL.' + name);
        return;
      }
      const pageObj = createBlank();
      let members = 0;
      Object.keys(source).forEach((key) => {
        const value = source[key];
        const path = 'WJL.' + name + '.' + key;
        if (typeof value === 'function') {
          if (publishFunction(pageObj, key, value.bind(source), path)) members++;
        } else if (value && typeof value === 'object') {
          if (publishLiveView(pageObj, source, key, path)) members++;
        } else if (publishRaw(pageObj, key, value, path)) {
          members++;
        }
      });
      if (members && publishRaw(ns, name, pageObj, 'WJL.' + name)) added++;
    }

    addApi('Toast', typeof Toast !== 'undefined' ? Toast : null);
    addApi('useDownload', typeof useDownload !== 'undefined' ? useDownload : (typeof window.useDownload !== 'undefined' ? window.useDownload : null));

    if (created) {
      if (!added) {
        console.warn('[Dynamic Ad Blocker] WJL export found no library APIs to publish.');
        return;
      }
      if (!writeWJL(ns)) return;
    }

    aliasPageWjl(ns);

    if (publishedBinder && typeof document !== 'undefined' && document && document.addEventListener) {
      document.addEventListener('submit', function (event) {
        if (!crossRealm) return;
        const form = event && event.target;
        if (!form || form.id !== '__binder_inner_form__') return;
        let fnName = '';
        try {
          const input = form.querySelector && form.querySelector('#__fn_name_input__');
          fnName = input && input.value ? String(input.value).trim() : '';
        } catch (e) {
          return;
        }
        if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(fnName)) return;
        let fn = null;
        try {
          const reg = readBinderRegistry();
          if (reg && typeof reg[fnName] === 'function') fn = reg[fnName];
        } catch (e) {}
        if (typeof fn !== 'function') {
          try { fn = window[fnName]; } catch (e) { return; }
        }
        if (typeof fn !== 'function') return;
        try {
          const dest = writable(pageWin);
          const bridged = bridgeFunction(fn, fnName);
          if (typeof exportFunction === 'function') exportFunction(bridged, dest, { defineAs: fnName });
          else if (typeof dest[fnName] === 'undefined') dest[fnName] = bridged;
        } catch (e) {
          console.warn('[Dynamic Ad Blocker] Could not publish ' + fnName + ' to the page.', e);
        }
      }, false);
    }
  } finally {
    removePageLeak('useDownload', typeof useDownload !== 'undefined' ? useDownload : window.useDownload);
    removePageLeak('bindUniversalButton', typeof bindUniversalButton === 'function' ? bindUniversalButton : null);
    removePageLeak('bindUniversalButtonAsync', typeof bindUniversalButtonAsync === 'function' ? bindUniversalButtonAsync : null);
  }

  function bridgeCallable(fn) {
    if (typeof fn !== 'function') return fn;
    if (!crossRealm) return fn;
    if (boundFnCache.has(fn)) return boundFnCache.get(fn);
    const bridged = bridgeFunction(fn);
    let exported = bridged;
    if (typeof exportFunction === 'function') {
      try { exported = exportFunction(bridged, pageWin); } catch (e) {}
    }
    try { boundFnCache.set(fn, exported); } catch (e) {}
    return exported;
  }

  function pageKeyList(keys) {
    const names = keys.map((key) => String(key));
    try {
      if (pageWin.Array && typeof pageWin.Array.from === 'function') {
        const arr = pageWin.Array.from(names);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) {}
    try {
      const Ctor = pageWin.Array || Array;
      const arr = new Ctor();
      if (Array.isArray(arr)) {
        names.forEach((key) => arr.push(key));
        return arr;
      }
    } catch (e) {}
    return names;
  }

  function publishLiveBound(target) {
    const registry = readBinderRegistry();
    if (!registry) return false;
    if (hasKey(target, 'bound')) {
      warnExists('WJL.bound');
      return false;
    }
    const dest = writable(target);
    const view = createBoundView();
    if (view) {
      try {
        dest.bound = view;
        return true;
      } catch (e) {
        warnAssign('WJL.bound', e);
      }
    }
    const getter = function () {
      const current = readBinderRegistry();
      if (!current) return createBlank();
      return crossRealm ? toPageValue(current) : current;
    };
    try {
      const define = (crossRealm && pageWin.Object && pageWin.Object.defineProperty)
        ? pageWin.Object.defineProperty
        : Object.defineProperty;
      const get = (crossRealm && typeof exportFunction === 'function') ? exportFunction(getter, pageWin) : getter;
      define(dest, 'bound', { configurable: true, enumerable: true, get: get });
      return true;
    } catch (err) {
      warnAssign('WJL.bound', err);
      return false;
    }
  }

  function createBoundView() {
    const registry = readBinderRegistry();
    if (!registry) return null;
    if (!crossRealm) return registry;

    const readProp = function (_target, prop) {
      if (typeof prop !== 'string' || prop === 'then') return undefined;
      const reg = readBinderRegistry();
      if (!reg) return undefined;
      let value;
      try { value = reg[prop]; } catch (e) { return undefined; }
      if (typeof value === 'function') return bridgeCallable(value);
      if (value == null || typeof value !== 'object') return value;
      return toPageValue(value);
    };
    const hasProp = function (_target, prop) {
      if (typeof prop !== 'string') return false;
      const reg = readBinderRegistry();
      return !!(reg && Object.prototype.hasOwnProperty.call(reg, prop));
    };
    const ownKeys = function () {
      const reg = readBinderRegistry();
      let keys = [];
      try { keys = reg ? Object.keys(reg) : []; } catch (e) {}
      return pageKeyList(keys);
    };
    const describeProp = function (_target, prop) {
      if (typeof prop !== 'string') return undefined;
      const reg = readBinderRegistry();
      if (!reg || !Object.prototype.hasOwnProperty.call(reg, prop)) return undefined;
      const value = readProp(_target, prop);
      const desc = createBlank();
      try {
        desc.configurable = true;
        desc.enumerable = true;
        desc.writable = true;
        desc.value = value;
        return desc;
      } catch (e) {
        return { configurable: true, enumerable: true, writable: true, value: value };
      }
    };

    if (typeof pageWin.Proxy !== 'function') return null;
    try {
      const handler = createBlank();
      const traps = { get: readProp, has: hasProp, ownKeys: ownKeys, getOwnPropertyDescriptor: describeProp };
      Object.keys(traps).forEach((key) => {
        let fn = traps[key];
        if (typeof exportFunction === 'function') {
          try { exportFunction(fn, handler, { defineAs: key }); return; } catch (e) {}
        }
        try { handler[key] = fn; } catch (e) {}
      });
      return new pageWin.Proxy(createBlank(), handler);
    } catch (e) {
      return null;
    }
  }

  function aliasPageWjl(ns) {
    let dest;
    try { dest = crossRealm ? writable(pageWin) : pageWin; } catch (e) { return; }
    let existing;
    try { existing = dest.wjl; } catch (e) { return; }
    if (existing != null && typeof existing !== 'object') {
      console.warn('[Dynamic Ad Blocker] window.wjl already exists and is not an object. wjl alias skipped.');
      return;
    }

    let shared = ns;
    try {
      if (dest.WJL && typeof dest.WJL === 'object') shared = dest.WJL;
    } catch (e) {}

    if (existing == null) {
      try { dest.wjl = shared; } catch (e) { warnAssign('window.wjl', e); }
      return;
    }
    try {
      if (existing === shared || writable(existing) === writable(shared)) return;
    } catch (e) {}

    const target = writable(existing);
    const source = writable(shared);
    let keys = [];
    try { keys = Object.keys(source); } catch (e) { return; }
    keys.forEach((key) => {
      if (hasKey(target, key)) {
        warnExists('wjl.' + key);
        return;
      }
      try {
        const define = (crossRealm && pageWin.Object && pageWin.Object.defineProperty)
          ? pageWin.Object.defineProperty
          : Object.defineProperty;
        const getDesc = (crossRealm && pageWin.Object && pageWin.Object.getOwnPropertyDescriptor)
          ? pageWin.Object.getOwnPropertyDescriptor
          : Object.getOwnPropertyDescriptor;
        const desc = getDesc(source, key);
        if (desc && (desc.get || desc.set)) {
          define(target, key, {
            configurable: true,
            enumerable: desc.enumerable !== false,
            get: desc.get,
            set: desc.set
          });
          return;
        }
        target[key] = source[key];
      } catch (e) {
        try { target[key] = source[key]; } catch (err) { warnAssign('wjl.' + key, err); }
      }
    });
  }
}

try {
  installPageWJL();
} catch (err) {
  console.warn('[Dynamic Ad Blocker] WJL export failed:', err);
}
// --- END WJL ---

function normalizeDomain(str) {
  if (!str || typeof str !== 'string') return '';
  return str.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').replace(/:\d+$/, '').trim().toLowerCase();
}

function getBaseDomain(hostname) {
  if (!hostname || typeof hostname !== 'string') return '';
  let host = normalizeDomain(hostname);

  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return host;
  if (host.includes(':')) return host;

  const parts = host.split('.');
  if (parts.length <= 2) return host;

  const twoLevelTlds = new Set([
    'co.kr', 'ne.kr', 'or.kr', 're.kr', 'pe.kr', 'go.kr', 'mil.kr', 'ac.kr', 'hs.kr', 'ms.kr', 'es.kr', 'sc.kr', 'kg.kr',
    'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
    'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk',
    'com.tw', 'org.tw', 'net.tw', 'idv.tw',
    'com.cn', 'net.cn', 'org.cn', 'gov.cn',
    'com.hk', 'org.hk', 'net.hk',
    'com.sg', 'net.sg', 'org.sg',
    'com.au', 'net.au', 'org.au',
    'com.br', 'net.br', 'org.br'
  ]);

  const lastTwo = parts.slice(-2).join('.');
  if (twoLevelTlds.has(lastTwo)) {
    if (parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return host;
  }

  return parts.slice(-2).join('.');
}

function isMatch(ruleStr, targetStr) {
  if (!ruleStr || !targetStr) return false;
  const cleanRule = ruleStr.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").trim().toLowerCase();
  const cleanTarget = targetStr.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").trim().toLowerCase();

  // 1. 정확히 지정한 도메인만 일치 (Strict Exact Match)
  if (cleanRule === cleanTarget) {
    return true;
  }

  // 2. 와일드카드(*)가 포함된 경우 패턴 매칭
  if (cleanRule.includes("*")) {
    const escaped = cleanRule.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    const wildcardRegexStr = escaped.replace(/\*/g, ".*");
    const regexStr = "^" + wildcardRegexStr + "$";
    try {
      const regex = new RegExp(regexStr);
      return regex.test(cleanTarget);
    } catch (e) {
      return false;
    }
  }

  return false;
}

function getRelevantHostsAndOrigins() {
  const hosts = new Set();

  // 1. 현재 프레임의 위치 정보
  try {
    if (window.location) {
      if (window.location.hostname) hosts.add(window.location.hostname);
      if (window.location.host) hosts.add(window.location.host);
      if (window.location.origin) hosts.add(window.location.origin);
      if (window.location.href) hosts.add(window.location.href);
    }
  } catch (e) {}

  // 2~5. 상위 창 및 조상 정보는 오직 iframe 내부일 때만 확인 (최상위 창의 이전 방문 사이트 referrer 오판 방지)
  if (window.top !== window.self) {
    // 최상위 창(window.top) 정보 (동일 도메인이면 직접 접근 가능)
    try {
      if (window.top && window.top.location) {
        if (window.top.location.hostname) hosts.add(window.top.location.hostname);
        if (window.top.location.host) hosts.add(window.top.location.host);
        if (window.top.location.origin) hosts.add(window.top.location.origin);
      }
    } catch (e) {}

    // 직속 부모 창(window.parent) 정보 (동일 도메인이면 직접 접근 가능)
    try {
      if (window.parent && window.parent.location) {
        if (window.parent.location.hostname) hosts.add(window.parent.location.hostname);
        if (window.parent.location.host) hosts.add(window.parent.location.host);
        if (window.parent.location.origin) hosts.add(window.parent.location.origin);
      }
    } catch (e) {}

    // Chrome/WebKit 등 모던 브라우저의 ancestorOrigins (iframe의 모든 조상 프레임 origin 배열)
    try {
      if (window.location && window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0) {
        for (let i = 0; i < window.location.ancestorOrigins.length; i++) {
          const ancestor = window.location.ancestorOrigins[i];
          if (ancestor) hosts.add(ancestor);
        }
      }
    } catch (e) {}

    // document.referrer (iframe을 삽입한 부모 페이지의 URL)
    try {
      if (document.referrer) {
        try {
          const refUrl = new URL(document.referrer);
          if (refUrl.hostname) hosts.add(refUrl.hostname);
          if (refUrl.origin) hosts.add(refUrl.origin);
        } catch (err) {
          hosts.add(document.referrer);
        }
      }
    } catch (e) {}
  }

  return Array.from(hosts);
}

function checkIsBlacklisted() {
  try {
    const cached = GM_getValue("cachedBlackList", []);
    if (!Array.isArray(cached) || cached.length === 0) return false;

    const candidates = getRelevantHostsAndOrigins();

    return candidates.some(cand => {
      const normCand = normalizeDomain(cand);
      if (!normCand) return false;

      return cached.some(item => {
        const normItem = normalizeDomain(item);
        if (!normItem) return false;
        if (normItem === normCand) return true;
        if (typeof isMatch === 'function' && isMatch(normItem, normCand)) return true;
        return false;
      });
    });
  } catch (e) {
    return false;
  }
}

async function handleBlacklistClick() {
  const gistConfig = typeof getGistConfig === "function" ? getGistConfig() : { gistId: "", token: "" };
  if (!gistConfig.gistId || !gistConfig.token) {
    if (typeof Toast !== "undefined" && Toast.show) {
      Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
    } else {
      alert("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
    }
    if (typeof showGistConfigModal === "function") {
      showGistConfigModal();
    }
    return;
  }

  try {
    const blackListGist = useGist(
      gistConfig.gistId, 
      gistConfig.token,
      gistConfig.blackListFileName || "ad_selector_blacklist.json",
    );
    const list = (await blackListGist.get()) || [];
    list.push(window.location.origin);
    const uniqueList = Array.from(new Set(list.map(JSON.stringify))).map((e) => JSON.parse(e));
    await blackListGist.set(uniqueList);
    GM_setValue("cachedBlackList", uniqueList);
    if (typeof Toast !== "undefined" && Toast.show) {
      Toast.show('성공적으로 블랙리스트에 추가되었습니다. 페이지를 새로고침합니다.');
    } else {
      alert('성공적으로 블랙리스트에 추가되었습니다. 페이지를 새로고침합니다.');
    }
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  } catch (e) {
    console.error("[Dynamic Ad Blocker] 블랙리스트 추가 실패:", e);
    alert("블랙리스트 추가 중 오류가 발생했습니다: " + (e.message || e));
  }
}

async function handleBlacklistReleaseClick() {
  const gistConfig = typeof getGistConfig === "function" ? getGistConfig() : { gistId: "", token: "" };
  const currentOrigin = window.location.origin;
  const currentHost = normalizeDomain(window.location.hostname || window.location.host);

  // 1. 로컬 캐시 즉시 정리
  try {
    const cachedList = GM_getValue("cachedBlackList", []);
    const updatedCached = (Array.isArray(cachedList) ? cachedList : []).filter(item => {
      const norm = normalizeDomain(item);
      return norm !== currentHost && item !== currentOrigin;
    });
    GM_setValue("cachedBlackList", updatedCached);
  } catch (e) {}

  // 2. Gist 동기화
  if (gistConfig.gistId && gistConfig.token && typeof useGist === "function") {
    try {
      const blackListGist = useGist(
        gistConfig.gistId, 
        gistConfig.token,
        gistConfig.blackListFileName || "ad_selector_blacklist.json",
      );
      const list = (await blackListGist.get()) || [];
      const updatedList = list.filter(item => {
        const norm = normalizeDomain(item);
        return norm !== currentHost && item !== currentOrigin;
      });
      await blackListGist.set(updatedList);
    } catch (e) {
      console.error("[Dynamic Ad Blocker] Gist 블랙리스트 동기화 실패:", e);
    }
  }

  if (typeof Toast !== "undefined" && Toast.show) {
    Toast.show('성공적으로 블랙리스트에서 제외되었습니다. 적용을 위해 페이지를 새로고침합니다.');
  } else {
    alert('성공적으로 블랙리스트에서 제외되었습니다. 새로고침합니다.');
  }
  setTimeout(() => {
    window.location.reload();
  }, 1000);
}

// Tampermonkey 4.20+ / Violentmonkey: {id, autoClose}로 같은 항목을 갱신한다.
// 그 외 매니저는 캡션 문자열만 등록하고, GM_unregisterMenuCommand가 있으면 그걸로 교체한다.
let menuOptionsMode = null;
const classicMenuIds = Object.create(null);

function gmMenuSupportsCommandOptions() {
  try {
    const info = typeof GM_info !== 'undefined' ? GM_info : null;
    if (!info) return false;
    const handler = String(info.scriptHandler || '').toLowerCase();
    const parts = String(info.version || '0').split('.').map((n) => parseInt(n, 10) || 0);
    const atLeast = (major, minor) => parts[0] > major || (parts[0] === major && parts[1] >= minor);
    if (handler.indexOf('tampermonkey') !== -1) return atLeast(4, 20);
    if (handler.indexOf('violentmonkey') !== -1) return atLeast(2, 15);
  } catch (e) {}
  return false;
}

function unregisterMenuCommand(id) {
  if (id == null || typeof GM_unregisterMenuCommand !== 'function') return;
  try { GM_unregisterMenuCommand(id); } catch (e) {}
  const handle = classicMenuIds[id];
  if (handle != null && handle !== true && handle !== id) {
    try { GM_unregisterMenuCommand(handle); } catch (e) {}
  }
  delete classicMenuIds[id];
}

function registerMenuCommand(id, caption, callback, autoClose) {
  if (typeof GM_registerMenuCommand !== 'function') return null;
  const wantOptions = menuOptionsMode === true || (menuOptionsMode == null && gmMenuSupportsCommandOptions());
  if (wantOptions && id) {
    try {
      GM_registerMenuCommand(caption, callback, { id: id, autoClose: autoClose !== false });
      menuOptionsMode = true;
      classicMenuIds[id] = id;
      return id;
    } catch (e) {
      menuOptionsMode = false;
    }
  }
  if (classicMenuIds[id] != null && typeof GM_unregisterMenuCommand === 'function') {
    unregisterMenuCommand(id);
  } else if (classicMenuIds[id] != null) {
    return classicMenuIds[id];
  }
  try {
    const handle = GM_registerMenuCommand(caption, callback);
    classicMenuIds[id] = handle != null ? handle : true;
    return classicMenuIds[id];
  } catch (e) {
    return null;
  }
}

function floatingMenuCaption() {
  return window.__adblock_isFloatingHidden ? '🎈 플로팅버튼: 숨김' : '🎈 플로팅버튼: 표시';
}

function blurMenuCaption() {
  let enabled = false;
  try { enabled = typeof isImageBlurEnabled === 'function' && isImageBlurEnabled(); } catch (e) {}
  return enabled ? '🖼️ 이미지 블러: ON' : '🖼️ 이미지 블러: OFF';
}

function openGistConfigFromMenu() {
  if (typeof window.__adblock_openGistConfig === 'function') {
    window.__adblock_openGistConfig();
  } else if (typeof showGistConfigModal === 'function') {
    showGistConfigModal();
  }
}

function openManualUpdate() {
  const updateUrl = 'https://raw.githubusercontent.com/SuperLeeK/tampermonkey-adblocker/main/adblocker.user.js';
  window.open(updateUrl, '_blank');
}

function onFloatingMenuClick() {
  if (typeof window.__adblock_toggleFloatingButton === 'function') {
    window.__adblock_toggleFloatingButton();
    return;
  }
  const uiGroup = document.getElementById('adblock-ui-group');
  if (uiGroup) {
    const isVisible = uiGroup.style.display !== 'none' && uiGroup.style.visibility !== 'hidden';
    if (isVisible) {
      window.__adblock_isFloatingHidden = true;
      uiGroup.style.display = 'none';
      if (typeof Toast !== 'undefined' && Toast.show) Toast.show('플로팅 버튼을 숨겼습니다.');
    } else {
      window.__adblock_isFloatingHidden = false;
      uiGroup.style.display = 'flex';
      uiGroup.style.visibility = 'visible';
      uiGroup.style.zIndex = '2147483647';
      if (document.body) document.body.appendChild(uiGroup);
      if (typeof Toast !== 'undefined' && Toast.show) Toast.show('플로팅 버튼을 띄웠습니다.');
    }
  }
  refreshAdblockMenuCommands();
}

function onBlurMenuClick() {
  if (typeof window.__adblock_toggleImageBlur === 'function') {
    window.__adblock_toggleImageBlur();
  }
}

function registerTampermonkeyMenuCommands(isBlacklisted = false) {
  if (window.top !== window.self) return; // iframe에서는 메뉴 등록 안함
  if (window.__adblockMenuRegistered) return;
  window.__adblockMenuRegistered = true;
  window.__adblockMenuBlacklisted = !!isBlacklisted;

  if (typeof GM_registerMenuCommand === 'undefined') return;

  try {
    if (isBlacklisted) {
      registerMenuCommand('adblock-blacklist-release', '🟢 블랙리스트 해제', () => {
        handleBlacklistReleaseClick();
      }, true);
      registerMenuCommand('adblock-gist-config', '⚙️ Gist 설정', openGistConfigFromMenu, true);
      registerMenuCommand('adblock-manual-update', '🔄 수동 업데이트', openManualUpdate, true);
      return;
    }

    registerMenuCommand('adblock-floating-toggle', floatingMenuCaption(), onFloatingMenuClick, false);
    registerMenuCommand('adblock-image-blur-toggle', blurMenuCaption(), onBlurMenuClick, false);
    registerMenuCommand('adblock-event-tracker', '🎧 이벤트 리스너 추적 결과', () => {
      if (typeof showCapturedEventsModal === 'function') showCapturedEventsModal();
    }, true);
    registerMenuCommand('adblock-gist-config', '⚙️ Gist 설정', openGistConfigFromMenu, true);
    registerMenuCommand('adblock-auth-config', '🔑 로그인 설정', () => {
      if (typeof showAuthConfigModal === 'function') showAuthConfigModal();
      else if (typeof Toast !== 'undefined' && Toast.show) Toast.show('로그인 설정 모달을 열 수 없습니다.');
    }, true);
    registerMenuCommand('adblock-delete-list', '🗑️ 설정 제거창', () => {
      if (typeof window.__adblock_openDeleteList === 'function') window.__adblock_openDeleteList();
      else if (typeof Toast !== 'undefined' && Toast.show) Toast.show('설정 제거창을 열 수 없습니다.');
    }, true);
    registerMenuCommand('adblock-blacklist-add', '⛔ 블랙리스트 추가', () => {
      handleBlacklistClick();
    }, true);
    registerMenuCommand('adblock-manual-update', '🔄 수동 업데이트', openManualUpdate, true);
  } catch (e) {}
}

function refreshAdblockMenuCommands() {
  if (!window.__adblockMenuRegistered || window.__adblockMenuBlacklisted) return;
  if (window.top !== window.self) return;
  registerMenuCommand('adblock-floating-toggle', floatingMenuCaption(), onFloatingMenuClick, false);
  registerMenuCommand('adblock-image-blur-toggle', blurMenuCaption(), onBlurMenuClick, false);
}

function initEventListenerTracker() {
  if (window.__adblockTrackerInitialized) return;
  window.__adblockTrackerInitialized = true;
  window.__adblockCapturedEvents = [];

  try {
    const targetProto = typeof EventTarget !== 'undefined' ? EventTarget.prototype : Element.prototype;
    const origAddEventListener = targetProto.addEventListener;

    targetProto.addEventListener = function(type, listener, options) {
      if (typeof listener === 'function') {
        try {
          const target = this;
          const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
          const isExtensionOrUi = tag.startsWith('nord') || tag.startsWith('pass') ||
            (target && target.id && (target.id.includes('nord') || target.id.startsWith('adblock-'))) ||
            (target && typeof target.className === 'string' && (target.className.includes('nord') || target.className.includes('adblock-')));

          if (!isExtensionOrUi) {
            const fnName = listener.name || '(익명 함수)';
            const fnCode = listener.toString();
            window.__adblockCapturedEvents.push({
              target: target,
              type: type,
              fnName: fnName,
              fnCode: fnCode,
              timestamp: Date.now()
            });
            if (window.__adblockCapturedEvents.length > 1500) {
              window.__adblockCapturedEvents.shift();
            }
          }
        } catch (e) {}
      }
      return origAddEventListener.call(this, type, listener, options);
    };
  } catch (e) {}
}

function showCapturedEventsModal() {
  const existing = document.getElementById("adblock-captured-events-modal");
  if (existing) existing.remove();

  const events = window.__adblockCapturedEvents || [];

  const modalContainer = document.createElement("div");
  modalContainer.id = "adblock-captured-events-modal";
  modalContainer.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 1000005;
    width: 650px;
    max-width: calc(100vw - 32px);
    max-height: 80vh;
    background: #18181b;
    color: #f4f4f5;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.7);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-sizing: border-box;
  `;

  modalContainer.innerHTML = `
    <div style="padding: 12px 16px; background: rgba(255, 255, 255, 0.05); border-bottom: 1px solid rgba(255, 255, 255, 0.1); display: flex; justify-content: space-between; align-items: center; user-select: none;">
      <span style="font-weight: 600; font-size: 13px; color: #a855f7;">🎧 이벤트 리스너 추적 목록 (<span id="adblock-events-count">${events.length}</span>개)</span>
      <button id="adblock-events-close" style="background: none; border: none; color: #a1a1aa; font-size: 18px; cursor: pointer; padding: 0 4px; line-height: 1;" title="닫기">&times;</button>
    </div>
    <div style="padding: 12px 16px; display: flex; gap: 8px; border-bottom: 1px solid rgba(255, 255, 255, 0.08); background: #09090b; align-items: center; flex-wrap: wrap;">
      <input type="text" id="adblock-events-search" placeholder="이벤트 타입, 함수명, DOM 태그 검색..." style="flex: 1; min-width: 180px; box-sizing: border-box; padding: 6px 10px; background: #18181b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 12px; outline: none;" />
      <button id="adblock-events-console-log" style="padding: 6px 10px; background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.4); border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500;">📋 콘솔 출력</button>
      <button id="adblock-events-clear" style="padding: 6px 10px; background: rgba(239, 68, 68, 0.2); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4); border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500;">🗑️ 기록 삭제</button>
    </div>
    <div id="adblock-events-list" style="flex: 1; overflow-y: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; max-height: calc(80vh - 110px);">
    </div>
  `;

  document.body.appendChild(modalContainer);

  const getTargetDescription = (target) => {
    if (!target) return "(Unknown Target)";
    if (target === window) return "window";
    if (target === document) return "document";
    if (target.tagName) {
      let desc = target.tagName.toLowerCase();
      if (target.id) desc += `#${target.id}`;
      if (target.className && typeof target.className === "string") {
        const classes = target.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
        if (classes) desc += `.${classes}`;
      }
      return desc;
    }
    return String(target);
  };

  const renderList = (filter = "") => {
    const listEl = document.getElementById("adblock-events-list");
    const countEl = document.getElementById("adblock-events-count");
    if (!listEl) return;

    const currentEvents = window.__adblockCapturedEvents || [];
    const query = filter.trim().toLowerCase();

    const filtered = currentEvents.filter((item) => {
      if (!query) return true;
      const targetStr = getTargetDescription(item.target).toLowerCase();
      const typeStr = (item.type || "").toLowerCase();
      const fnStr = (item.fnName || "").toLowerCase();
      return targetStr.includes(query) || typeStr.includes(query) || fnStr.includes(query);
    });

    if (countEl) countEl.textContent = filtered.length;

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="text-align: center; padding: 24px; color: #71717a; font-size: 12px;">수집된 이벤트 리스너가 없거나 검색 결과가 없습니다.</div>`;
      return;
    }

    listEl.innerHTML = filtered.slice().reverse().map((item, idx) => {
      const targetDesc = getTargetDescription(item.target);
      const timeStr = item.timestamp ? new Date(item.timestamp).toLocaleTimeString() : "";
      const eventTypeColor = item.type === "click" ? "#f59e0b" : item.type === "scroll" ? "#3b82f6" : "#a855f7";

      return `
        <div style="background: #27272a; border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 6px; padding: 10px; font-size: 12px; display: flex; flex-direction: column; gap: 6px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span style="background: ${eventTypeColor}22; color: ${eventTypeColor}; border: 1px solid ${eventTypeColor}44; padding: 2px 6px; border-radius: 4px; font-weight: 600; font-size: 11px;">${item.type}</span>
              <span style="font-family: monospace; color: #4ade80; font-weight: 500;">${targetDesc}</span>
            </div>
            <span style="color: #71717a; font-size: 11px;">${timeStr}</span>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center; color: #a1a1aa; font-size: 11px;">
            <span>함수: <strong style="color: #e4e4e7;">${item.fnName || '(익명)'}</strong></span>
            <button class="adblock-events-highlight-btn" data-idx="${filtered.length - 1 - idx}" style="background: none; border: none; color: #60a5fa; cursor: pointer; text-decoration: underline; font-size: 11px;">요소 탐색</button>
          </div>
          <details style="margin-top: 2px;">
            <summary style="color: #71717a; cursor: pointer; font-size: 11px; user-select: none;">코드 보기</summary>
            <pre style="margin: 6px 0 0 0; padding: 8px; background: #09090b; color: #f4f4f5; border-radius: 4px; font-family: monospace; font-size: 11px; white-space: pre-wrap; word-break: break-all; max-height: 120px; overflow-y: auto;">${(item.fnCode || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
          </details>
        </div>
      `;
    }).join("");

    listEl.querySelectorAll(".adblock-events-highlight-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const itemIdx = parseInt(e.target.getAttribute("data-idx"), 10);
        const item = filtered[itemIdx];
        if (item && item.target && item.target.scrollIntoView) {
          try {
            item.target.scrollIntoView({ behavior: "smooth", block: "center" });
            const origOutline = item.target.style.outline;
            item.target.style.outline = "3px solid #a855f7";
            setTimeout(() => {
              item.target.style.outline = origOutline;
            }, 2000);
            if (typeof Toast !== "undefined" && Toast.show) Toast.show("해당 요소로 이동했습니다.");
          } catch (err) {}
        } else {
          if (typeof Toast !== "undefined" && Toast.show) Toast.show("요소를 찾을 수 없거나 window/document 객체입니다.");
        }
      });
    });
  };

  renderList();

  document.getElementById("adblock-events-close")?.addEventListener("click", () => modalContainer.remove());

  document.getElementById("adblock-events-search")?.addEventListener("input", (e) => {
    renderList(e.target.value);
  });

  document.getElementById("adblock-events-console-log")?.addEventListener("click", () => {
    console.log("[AdBlocker Captured Events]", window.__adblockCapturedEvents);
    if (typeof Toast !== "undefined" && Toast.show) Toast.show("콘솔에 추적 결과를 출력했습니다 (F12 참고).");
  });

  document.getElementById("adblock-events-clear")?.addEventListener("click", () => {
    window.__adblockCapturedEvents = [];
    renderList();
    if (typeof Toast !== "undefined" && Toast.show) Toast.show("추적 기록이 삭제되었습니다.");
  });
}

function getReactAndDomHandlers(el) {
  if (!el || typeof el !== 'object' || !el.tagName) return [];
  const handlers = [];

  // 1. React Props & Fiber Handlers
  try {
    const keys = Object.keys(el);
    const reactKey = keys.find(k => 
      k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$') || k.startsWith('__reactFiber$')
    );

    if (reactKey && el[reactKey]) {
      let props = el[reactKey];
      if (props.memoizedProps) props = props.memoizedProps;
      if (props) {
        Object.keys(props).forEach(propKey => {
          if (propKey.startsWith('on') && typeof props[propKey] === 'function') {
            const fn = props[propKey];
            handlers.push({
              source: 'React Component',
              eventType: propKey.substring(2).toLowerCase(),
              propName: propKey,
              fnName: fn.name || '(익명 React 핸들러)',
              fnCode: fn.toString(),
              fn: fn
            });
          }
        });
      }
    }
  } catch (e) {}

  // 2. Inline DOM Handlers (onclick, onchange, etc.)
  try {
    for (let prop in el) {
      if (prop.startsWith('on') && typeof el[prop] === 'function') {
        const fn = el[prop];
        handlers.push({
          source: 'DOM Inline',
          eventType: prop.substring(2).toLowerCase(),
          propName: prop,
          fnName: fn.name || '(익명 Inline 핸들러)',
          fnCode: fn.toString(),
          fn: fn
        });
      }
    }
  } catch (e) {}

  // 3. Captured addEventListener match
  try {
    if (window.__adblockCapturedEvents) {
      window.__adblockCapturedEvents.forEach(evt => {
        if (evt.target === el || (el.contains && evt.target && el.contains(evt.target))) {
          handlers.push({
            source: 'addEventListener',
            eventType: evt.type,
            propName: `addEventListener('${evt.type}')`,
            fnName: evt.fnName,
            fnCode: evt.fnCode
          });
        }
      });
    }
  } catch (e) {}

  return handlers;
}

function getGistConfig() {
  const defaultConfig = {
    gistId: "",
    token: "",
    fileName: "ad_selector_list.json",
    blackListFileName: "ad_selector_blacklist.json",
    authFileName: "ad_selector_auth.json",
    bookmarkFileName: "ad_selector_bookmarks.json",
    toggleFileName: "ad_selector_toggles.json"
  };

  const saved = GM_getValue("gist_config", null);
  if (!saved) return defaultConfig;
  return { ...defaultConfig, ...saved };
}

function setGistConfig(config) {
  GM_setValue("gist_config", config);
}

/* ==========================================================================
   🔑 자동 로그인 & 넘버링 도메인 헬스체크 모듈
   ========================================================================== */

function getAuthConfigs() {
  try {
    const data = GM_getValue("adblocker_auth_configs", null);
    if (data && typeof data === "object") return data;
  } catch (e) {}
  return {};
}

async function syncAuthConfigsToGist(configs) {
  const gistConfig = getGistConfig();
  if (!gistConfig || !gistConfig.gistId || !gistConfig.token) {
    throw new Error("Gist 설정(Gist ID 및 GitHub Token)이 없습니다.");
  }
  if (typeof useGist !== "function") {
    throw new Error("useGist 라이브러리를 찾을 수 없습니다.");
  }
  const { set } = useGist(
    gistConfig.gistId,
    gistConfig.token,
    gistConfig.authFileName || "ad_selector_auth.json"
  );
  await set(configs);
}

async function setAuthConfigs(configs, syncToGist = true) {
  if (syncToGist) {
    await syncAuthConfigsToGist(configs);
  }
  try {
    GM_setValue("adblocker_auth_configs", configs);
  } catch (e) {}
}

function getAuthConfigForHost(hostname) {
  const configs = getAuthConfigs();
  const host = hostname || window.location.hostname;
  
  if (configs[host]) return { pattern: host, config: configs[host] };
  
  for (const pattern of Object.keys(configs)) {
    if (pattern.includes("*")) {
      if (isMatch(pattern, host)) {
        return { pattern, config: configs[pattern] };
      }
    }
  }
  return null;
}

function startAuthConfigPicker(targetInputId, modalContainer, fieldName = "선택자") {
  if (typeof Toast !== "undefined" && Toast.show) {
    Toast.show(`🎯 [${fieldName}] 요소를 클릭하세요. (취소: ESC)`);
  }
  
  if (modalContainer) modalContainer.style.display = "none";
  
  let overlay = document.getElementById("adblock-auth-picker-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "adblock-auth-picker-overlay";
    overlay.style.cssText = `
      position: absolute;
      pointer-events: none;
      z-index: 2147483646;
      border: 2px dashed #06b6d4;
      background: rgba(6, 182, 212, 0.22);
      box-shadow: 0 0 10px rgba(6, 182, 212, 0.5);
      transition: all 0.05s ease;
      display: none;
      box-sizing: border-box;
    `;
    (document.body || document.documentElement).appendChild(overlay);
  }

  const prevCursor = document.body ? document.body.style.cursor : '';
  if (document.body) document.body.style.cursor = 'crosshair';

  function onMouseMove(e) {
    const target = e.target;
    if (!target || target === overlay || isAdblockUiNode(target) || target.closest('#adblock-auth-modal') || target.closest('#adblock-selector-modal')) {
      overlay.style.display = "none";
      return;
    }
    const rect = target.getBoundingClientRect();
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
    overlay.style.position = "absolute";
    overlay.style.left = `${rect.left + scrollLeft}px`;
    overlay.style.top = `${rect.top + scrollTop}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    overlay.style.display = "block";
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    
    const target = e.target;
    cleanup();
    
    if (target && target !== overlay && !isAdblockUiNode(target) && !target.closest('#adblock-auth-modal') && !target.closest('#adblock-selector-modal')) {
      const initialSel = getUniqueSelector(target);
      showSelectorModal({
        initialElement: target,
        initialSelector: initialSel,
        type: 'auth',
        authTitle: fieldName,
        onConfirm: (result) => {
          const inputEl = document.getElementById(targetInputId);
          if (inputEl && result && result.selector) {
            inputEl.value = result.selector;
            if (typeof Toast !== "undefined" && Toast.show) {
              Toast.show(`🎯 [${fieldName}] 선택자 적용: ${result.selector}`);
            }
          }
          if (modalContainer) modalContainer.style.display = "block";
        },
        onCancel: () => {
          if (modalContainer) modalContainer.style.display = "block";
        }
      });
    } else {
      if (modalContainer) modalContainer.style.display = "block";
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      cleanup();
      if (modalContainer) modalContainer.style.display = "block";
      if (typeof Toast !== "undefined" && Toast.show) Toast.show("선택 지정을 취소했습니다.");
    }
  }

  function cleanup() {
    window.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKeyDown, true);
    if (overlay) overlay.style.display = "none";
    if (document.body) document.body.style.cursor = prevCursor;
  }

  window.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKeyDown, true);
}

function showAuthConfigModal() {
  const existing = document.getElementById("adblock-auth-modal");
  if (existing) existing.remove();

  const currentHost = window.location.hostname;
  const wildcardDomain = getWildcardDomain(currentHost);
  const isNumeric = hasNumericDomain(currentHost);

  const matched = getAuthConfigForHost(currentHost);
  const initialConfig = matched ? matched.config : {
    idSelector: "#id, #login_id, input[name='id'], input[name='username']",
    pwSelector: "#pw, #login_pw, input[name='pw'], input[type='password']",
    btnSelector: "#btn_login, button[type='submit'], .btn_login",
    username: "",
    password: "",
    enabled: true,
    useWildcard: isNumeric
  };

  const modalContainer = document.createElement("div");
  modalContainer.id = "adblock-auth-modal";
  modalContainer.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 1000005;
    width: 460px;
    max-width: calc(100vw - 32px);
    background: #18181b;
    color: #f4f4f5;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
    padding: 20px;
    box-sizing: border-box;
  `;

  modalContainer.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; border-bottom: 1px solid rgba(255, 255, 255, 0.1); padding-bottom: 10px;">
      <h3 style="margin: 0; font-size: 16px; font-weight: 700; color: #38bdf8; display: flex; align-items: center; gap: 6px;">
        🔑 자동 로그인 설정
      </h3>
      <button id="adblock-auth-close-btn" style="background: none; border: none; color: #a1a1aa; font-size: 18px; cursor: pointer; padding: 2px 6px; border-radius: 4px;">✕</button>
    </div>

    <div style="margin-bottom: 12px; font-size: 12px; color: #a1a1aa; line-height: 1.4;">
      현재 도메인: <strong style="color: #f4f4f5;">${currentHost}</strong>
    </div>

    <div style="margin-bottom: 14px;">
      <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; cursor: pointer; color: #fbbf24;">
        <input type="checkbox" id="adblock-auth-wildcard" ${initialConfig.useWildcard ? 'checked' : ''} style="accent-color: #f59e0b; width: 15px; height: 15px;" />
        와일드카드 넘버링 도메인 적용 <span style="font-family: monospace; font-size: 11px; opacity: 0.9;">(${wildcardDomain})</span>
      </label>
    </div>

    <div style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px;">
      <div>
        <label style="display: block; margin-bottom: 4px; font-weight: 600; color: #e4e4e7;">아이디 (ID) Selector</label>
        <div style="display: flex; gap: 6px;">
          <input type="text" id="adblock-auth-id-sel" value="${initialConfig.idSelector || ''}" placeholder="예: #login_id" style="flex: 1; background: #27272a; border: 1px solid #3f3f46; color: #fff; border-radius: 6px; padding: 6px 10px; font-family: monospace; font-size: 12px;" />
          <button type="button" id="adblock-auth-pick-id" style="background: #0284c7; color: white; border: none; border-radius: 6px; padding: 0 10px; cursor: pointer; font-size: 12px;">🎯 선택</button>
        </div>
      </div>

      <div>
        <label style="display: block; margin-bottom: 4px; font-weight: 600; color: #e4e4e7;">비밀번호 (PW) Selector</label>
        <div style="display: flex; gap: 6px;">
          <input type="text" id="adblock-auth-pw-sel" value="${initialConfig.pwSelector || ''}" placeholder="예: #login_pw" style="flex: 1; background: #27272a; border: 1px solid #3f3f46; color: #fff; border-radius: 6px; padding: 6px 10px; font-family: monospace; font-size: 12px;" />
          <button type="button" id="adblock-auth-pick-pw" style="background: #0284c7; color: white; border: none; border-radius: 6px; padding: 0 10px; cursor: pointer; font-size: 12px;">🎯 선택</button>
        </div>
      </div>

      <div>
        <label style="display: block; margin-bottom: 4px; font-weight: 600; color: #e4e4e7;">로그인 버튼 Selector</label>
        <div style="display: flex; gap: 6px;">
          <input type="text" id="adblock-auth-btn-sel" value="${initialConfig.btnSelector || ''}" placeholder="예: #btn_login" style="flex: 1; background: #27272a; border: 1px solid #3f3f46; color: #fff; border-radius: 6px; padding: 6px 10px; font-family: monospace; font-size: 12px;" />
          <button type="button" id="adblock-auth-pick-btn" style="background: #0284c7; color: white; border: none; border-radius: 6px; padding: 0 10px; cursor: pointer; font-size: 12px;">🎯 선택</button>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 4px;">
        <div>
          <label style="display: block; margin-bottom: 4px; font-weight: 600; color: #e4e4e7;">저장할 아이디 (ID)</label>
          <input type="text" id="adblock-auth-username" value="${initialConfig.username || ''}" placeholder="아이디 입력" style="width: 100%; background: #27272a; border: 1px solid #3f3f46; color: #fff; border-radius: 6px; padding: 6px 10px; box-sizing: border-box;" />
        </div>
        <div>
          <label style="display: block; margin-bottom: 4px; font-weight: 600; color: #e4e4e7;">저장할 비밀번호 (PW)</label>
          <input type="text" id="adblock-auth-password" value="${initialConfig.password || ''}" placeholder="비밀번호 입력" style="width: 100%; background: #27272a; border: 1px solid #3f3f46; color: #fff; border-radius: 6px; padding: 6px 10px; box-sizing: border-box;" />
        </div>
      </div>
    </div>

    <div style="margin-bottom: 16px;">
      <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; cursor: pointer;">
        <input type="checkbox" id="adblock-auth-enabled" ${initialConfig.enabled !== false ? 'checked' : ''} style="accent-color: #06b6d4; width: 15px; height: 15px;" />
        자동 로그인 기능 활성화
      </label>
    </div>

    <div style="display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; border-top: 1px solid rgba(255, 255, 255, 0.1); padding-top: 14px;">
      <div style="display: flex; gap: 6px;">
        <button id="adblock-auth-export-btn" style="background: #374151; color: #e5e7eb; border: 1px solid #4b5563; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px;">📥 JSON 내보내기</button>
        <button id="adblock-auth-import-btn" style="background: #374151; color: #e5e7eb; border: 1px solid #4b5563; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px;">📤 불러오기</button>
        <input type="file" id="adblock-auth-file-input" accept=".json" style="display: none;" />
      </div>
      <div style="display: flex; gap: 6px;">
        ${matched ? `<button id="adblock-auth-delete-btn" style="background: #ef4444; color: white; border: none; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 12px;">🗑️ 삭제</button>` : ''}
        <button id="adblock-auth-save-btn" style="background: #06b6d4; color: white; border: none; border-radius: 6px; padding: 6px 14px; font-weight: 600; cursor: pointer; font-size: 12px;">💾 저장</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalContainer);

  document.getElementById("adblock-auth-close-btn").onclick = () => modalContainer.remove();
  
  document.getElementById("adblock-auth-pick-id").onclick = () => startAuthConfigPicker("adblock-auth-id-sel", modalContainer, "아이디(ID)");
  document.getElementById("adblock-auth-pick-pw").onclick = () => startAuthConfigPicker("adblock-auth-pw-sel", modalContainer, "비밀번호(PW)");
  document.getElementById("adblock-auth-pick-btn").onclick = () => startAuthConfigPicker("adblock-auth-btn-sel", modalContainer, "로그인 버튼");

  document.getElementById("adblock-auth-save-btn").onclick = async () => {
    const gistConfig = getGistConfig();
    if (!gistConfig.gistId || !gistConfig.token) {
      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show("⚠️ Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
      }
      showGistConfigModal();
      return;
    }

    const saveBtn = document.getElementById("adblock-auth-save-btn");
    const originalText = saveBtn.innerText;
    saveBtn.innerText = "⏳ Gist 저장 중...";
    saveBtn.disabled = true;

    try {
      const useWildcard = document.getElementById("adblock-auth-wildcard").checked;
      const targetKey = useWildcard ? wildcardDomain : currentHost;
      
      const configData = {
        hostPattern: targetKey,
        idSelector: document.getElementById("adblock-auth-id-sel").value.trim(),
        pwSelector: document.getElementById("adblock-auth-pw-sel").value.trim(),
        btnSelector: document.getElementById("adblock-auth-btn-sel").value.trim(),
        username: document.getElementById("adblock-auth-username").value,
        password: document.getElementById("adblock-auth-password").value,
        enabled: document.getElementById("adblock-auth-enabled").checked,
        useWildcard: useWildcard
      };

      const configs = getAuthConfigs();
      configs[targetKey] = configData;
      await setAuthConfigs(configs, true);

      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show(`🔑 [${targetKey}] Gist 동기화 및 저장 완료!`);
      }
      try {
        sessionStorage.removeItem(`__adblock_auth_attempts_${currentHost}`);
        sessionStorage.removeItem(`__adblock_auth_attempts_${targetKey}`);
      } catch (e) {}
      window.__adblock_auth_done = false;
      window.__adblock_auth_warned = false;
      modalContainer.remove();
      initAutoLoginEngine();
    } catch (err) {
      console.error("[Adblocker] 로그인 설정 저장/Gist 동기화 실패:", err);
      saveBtn.innerText = originalText;
      saveBtn.disabled = false;
      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show(`❌ Gist 동기화 실패: ${err.message || "오류 발생"}`);
      }
    }
  };

  const deleteBtn = document.getElementById("adblock-auth-delete-btn");
  if (deleteBtn && matched) {
    deleteBtn.onclick = async () => {
      const gistConfig = getGistConfig();
      if (!gistConfig.gistId || !gistConfig.token) {
        if (typeof Toast !== "undefined" && Toast.show) {
          Toast.show("⚠️ Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
        }
        showGistConfigModal();
        return;
      }

      const originalText = deleteBtn.innerText;
      deleteBtn.innerText = "⏳ 삭제 중...";
      deleteBtn.disabled = true;

      try {
        const configs = getAuthConfigs();
        delete configs[matched.pattern];
        await setAuthConfigs(configs, true);
        if (typeof Toast !== "undefined" && Toast.show) {
          Toast.show(`🗑️ [${matched.pattern}] 설정을 삭제하고 Gist에 반영했습니다.`);
        }
        modalContainer.remove();
      } catch (err) {
        console.error("[Adblocker] 로그인 설정 삭제 실패:", err);
        deleteBtn.innerText = originalText;
        deleteBtn.disabled = false;
        if (typeof Toast !== "undefined" && Toast.show) {
          Toast.show(`❌ Gist 삭제 실패: ${err.message || "오류 발생"}`);
        }
      }
    };
  }

  document.getElementById("adblock-auth-export-btn").onclick = () => {
    const configs = getAuthConfigs();
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(configs, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute("href", dataStr);
    downloadAnchor.setAttribute("download", "ad_selector_auth.json");
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    if (typeof Toast !== "undefined" && Toast.show) {
      Toast.show("📥 ad_selector_auth.json 다운로드 완료");
    }
  };

  const fileInput = document.getElementById("adblock-auth-file-input");
  document.getElementById("adblock-auth-import-btn").onclick = () => fileInput.click();
  fileInput.onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const imported = JSON.parse(event.target.result);
        if (imported && typeof imported === 'object') {
          const current = getAuthConfigs();
          const merged = { ...current, ...imported };
          await setAuthConfigs(merged, true);
          if (typeof Toast !== "undefined" && Toast.show) {
            Toast.show("📤 ad_selector_auth.json 설정을 불러와 Gist에 동기화했습니다.");
          }
          modalContainer.remove();
          showAuthConfigModal();
          initAutoLoginEngine();
        }
      } catch (err) {
        if (typeof Toast !== "undefined" && Toast.show) {
          Toast.show(`❌ 불러오기/동기화 실패: ${err.message || "JSON 파싱 에러"}`);
        }
      }
    };
    reader.readAsText(file);
  };
}

function initAutoLoginEngine() {
  if (window.__adblock_auth_done) return;

  const currentHost = window.location.hostname;
  const matched = getAuthConfigForHost(currentHost);
  if (!matched || !matched.config || matched.config.enabled === false) return;

  const cfg = matched.config;
  if (!cfg.idSelector && !cfg.pwSelector && !cfg.btnSelector) return;

  const ATTEMPT_KEY = `__adblock_auth_attempts_${currentHost}`;
  const MAX_ATTEMPTS = 3;
  const COOLDOWN_MS = 60 * 1000;

  function getAttemptInfo() {
    try {
      const raw = sessionStorage.getItem(ATTEMPT_KEY);
      if (!raw) return { count: 0, timestamp: 0 };
      const parsed = JSON.parse(raw);
      if (Date.now() - (parsed.timestamp || 0) > COOLDOWN_MS) {
        sessionStorage.removeItem(ATTEMPT_KEY);
        return { count: 0, timestamp: 0 };
      }
      return parsed;
    } catch (e) {
      return { count: 0, timestamp: 0 };
    }
  }

  function recordAttempt(count) {
    try {
      sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify({
        count: count,
        timestamp: Date.now()
      }));
    } catch (e) {}
  }

  const attemptInfo = getAttemptInfo();
  if (attemptInfo.count >= MAX_ATTEMPTS) {
    if (!window.__adblock_auth_warned) {
      window.__adblock_auth_warned = true;
      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show(`⚠️ 자동 로그인이 연속으로 실패하여 중단되었습니다. (최대 ${MAX_ATTEMPTS}회 초과)`);
      }
      console.warn(`[Adblocker] ${currentHost} 자동 로그인이 연속 ${attemptInfo.count}회 실패하여 중단되었습니다.`);
    }
    return;
  }

  function attemptFillAndLogin() {
    if (window.__adblock_auth_done) return true;

    const idEl = cfg.idSelector ? document.querySelector(cfg.idSelector) : null;
    const pwEl = cfg.pwSelector ? document.querySelector(cfg.pwSelector) : null;
    const btnEl = cfg.btnSelector ? document.querySelector(cfg.btnSelector) : null;

    let filled = false;

    if (idEl && cfg.username && idEl.value !== cfg.username) {
      idEl.value = cfg.username;
      idEl.dispatchEvent(new Event('input', { bubbles: true }));
      idEl.dispatchEvent(new Event('change', { bubbles: true }));
      idEl.dispatchEvent(new Event('blur', { bubbles: true }));
      filled = true;
    }

    if (pwEl && cfg.password && pwEl.value !== cfg.password) {
      pwEl.value = cfg.password;
      pwEl.dispatchEvent(new Event('input', { bubbles: true }));
      pwEl.dispatchEvent(new Event('change', { bubbles: true }));
      pwEl.dispatchEvent(new Event('blur', { bubbles: true }));
      filled = true;
    }

    if (btnEl && (filled || (idEl && idEl.value) || (pwEl && pwEl.value))) {
      window.__adblock_auth_done = true;
      const currentAttempt = attemptInfo.count + 1;
      recordAttempt(currentAttempt);

      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show(`🔑 자동 로그인을 실행합니다... (${currentAttempt}/${MAX_ATTEMPTS})`);
      }
      setTimeout(() => {
        try {
          btnEl.click();
        } catch (e) {
          if (btnEl.form) btnEl.form.submit();
        }
      }, 300);
      return true;
    }
    return false;
  }

  if (document.readyState === "complete" || document.readyState === "interactive") {
    attemptFillAndLogin();
  } else {
    document.addEventListener("DOMContentLoaded", attemptFillAndLogin);
  }

  const observer = new MutationObserver(() => {
    if (attemptFillAndLogin()) {
      observer.disconnect();
    }
  });

  try {
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  } catch (e) {}

  setTimeout(attemptFillAndLogin, 1000);
  setTimeout(attemptFillAndLogin, 2500);
  setTimeout(attemptFillAndLogin, 5000);
}

function initDomainHealthCheck() {
  const currentHost = window.location.hostname;
  if (!hasNumericDomain(currentHost)) return;
  if (window.__adblock_healthcheck_active) return;
  window.__adblock_healthcheck_active = true;

  let failCount = 0;

  function getNextNumberedDomain(host) {
    return host.replace(/(\d+)/, (match, p1) => {
      const num = parseInt(p1, 10);
      return (num + 1).toString();
    });
  }

  function checkHealth() {
    fetch(window.location.origin + '/', { method: 'HEAD', cache: 'no-store' })
      .then(res => {
        if (res.ok || res.status < 500) {
          failCount = 0;
        } else {
          failCount++;
        }
      })
      .catch(() => {
        failCount++;
        if (failCount >= 2) {
          const nextHost = getNextNumberedDomain(currentHost);
          if (nextHost && nextHost !== currentHost) {
            const nextOrigin = `${window.location.protocol}//${nextHost}`;
            fetch(nextOrigin + '/', { method: 'HEAD', mode: 'no-cors' })
              .then(() => {
                if (typeof Toast !== "undefined" && Toast.show) {
                  Toast.show(`⚠️ 현재 도메인이 응답하지 않아 최신 도메인(${nextHost})으로 이동합니다.`);
                }
                setTimeout(() => {
                  const targetUrl = window.location.href.replace(currentHost, nextHost);
                  window.location.replace(targetUrl);
                }, 1200);
              })
              .catch(() => {});
          }
        }
      });
  }

  setInterval(checkHealth, 15000);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      initAutoLoginEngine();
      initDomainHealthCheck();
    });
  } else {
    initAutoLoginEngine();
    initDomainHealthCheck();
  }
}

/* ==========================================================================
   🔖 플로팅 버튼 드래그 헬퍼 & 넘버링 도메인 대응 Gist 북마크 모듈
   ========================================================================== */

/**
 * 플로팅 버튼을 마우스 및 모바일 터치(Pointer Events)로 드래그할 수 있게 하고,
 * 화면 절반(50%)을 기준으로 왼쪽/오른쪽 벽면(10px)에 스냅하며, 창 크기 축소 시 창 하단 + 10px 위치로 자동 보정합니다.
 */
/**
 * User-Agent 기반 모바일 웹 환경 판별
 */
function isMobileEnv() {
  const ua = navigator.userAgent || "";
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
}

/**
 * 플랫폼(모바일 / PC)별 독립 스토리지 키 생성
 */
function getPlatformStorageKey(baseKey) {
  const platform = isMobileEnv() ? "mobile" : "pc";
  return `${baseKey}_${platform}`;
}

/**
 * 플로팅 버튼 간 충돌 감지 및 북마크 버튼 상단 자동 배치
 * 두 버튼이 같은 벽면(left 또는 right)에 있고 수직으로 겹칠 때, 북마크 버튼을 기본 버튼 위로 배치
 */
function resolveFabCollision() {
  const defaultEl = document.getElementById("adblock-ui-group");
  const bookmarkEl = document.getElementById("adblock-bookmark-ui-group");
  if (!defaultEl || !bookmarkEl) return;

  const defStorageKey = getPlatformStorageKey("adblock_fab_position");
  const bmStorageKey = getPlatformStorageKey("adblock_bookmark_fab_position");

  const defPos = GM_getValue(defStorageKey, null);
  const bmPos = GM_getValue(bmStorageKey, null);

  const defSide = (defPos && (defPos.side === 'left' || defPos.side === 'right')) ? defPos.side : 'left';
  const bmSide = (bmPos && (bmPos.side === 'left' || bmPos.side === 'right')) ? bmPos.side : 'right';

  if (defSide === bmSide) {
    const fabSize = (window.innerWidth <= 768) ? 36 : 42;
    const minGap = 8;
    const spacing = fabSize + minGap;

    const winH = window.innerHeight;
    const defRect = defaultEl.getBoundingClientRect();
    const bmRect = bookmarkEl.getBoundingClientRect();

    if (!defRect.height || !bmRect.height) return;

    const defBottom = winH - defRect.bottom;
    const bmBottom = winH - bmRect.bottom;

    // 만약 두 버튼의 bottom 위치 차이가 spacing 미만이면 겹침 발생
    if (Math.abs(bmBottom - defBottom) < spacing) {
      // 북마크 버튼이 기본 버튼의 위쪽(더 큰 bottom)에 위치하도록 자동 배치
      let targetBmBottom = defBottom + spacing;
      if (targetBmBottom > winH - fabSize - 10) {
        targetBmBottom = Math.max(10, winH - fabSize - 10);
      }
      bookmarkEl.style.setProperty("bottom", `${targetBmBottom}px`, "important");
      bookmarkEl.style.setProperty("top", "auto", "important");
      GM_setValue(bmStorageKey, { bottom: targetBmBottom, side: bmSide });
    }
  }
}

function makeElementDraggable(element, handle, baseStorageKey, options = {}) {
  if (!element || !handle) return;

  const storageKey = getPlatformStorageKey(baseStorageKey);
  const defaultSide = options.defaultSide || options.side || 'left';
  const margin = typeof options.margin === 'number' ? options.margin : 10;
  const defaultBottom = typeof options.defaultBottom === 'number' ? options.defaultBottom : 20;
  const fitElement = !!options.fitElement;
  const edge = fitElement ? margin : 10;

  // 기존 키(baseStorageKey)에서 초기 1회 마이그레이션 지원
  let savedPos = GM_getValue(storageKey, null);
  if (!savedPos) {
    const legacyPos = GM_getValue(baseStorageKey, null);
    if (legacyPos) {
      savedPos = legacyPos;
      try {
        GM_setValue(storageKey, legacyPos);
      } catch (e) {}
    }
  }

  let currentSide = (savedPos && (savedPos.side === 'left' || savedPos.side === 'right')) ? savedPos.side : defaultSide;

  // 이전 버전의 top 저장 데이터 호환
  let initialBottom = defaultBottom;
  if (savedPos) {
    if (typeof savedPos.bottom === 'number') {
      initialBottom = savedPos.bottom;
    } else if (typeof savedPos.top === 'number') {
      const fabSize = (window.innerWidth <= 768) ? 36 : 42;
      initialBottom = Math.max(10, window.innerHeight - savedPos.top - fabSize);
    }
  }

  const applyHorizontal = (side) => {
    currentSide = side;
    if (side === 'left') {
      element.style.setProperty("left", `${margin}px`, "important");
      element.style.setProperty("right", "auto", "important");
      element.style.setProperty("align-items", "flex-start", "important");
    } else {
      element.style.setProperty("right", `${margin}px`, "important");
      element.style.setProperty("left", "auto", "important");
      element.style.setProperty("align-items", "flex-end", "important");
    }
  };

  const setBottomPosition = (bottomPx, shouldSave = false) => {
    const winH = window.innerHeight;
    let maxBottom;
    if (fitElement) {
      const elH = element.getBoundingClientRect().height || 0;
      maxBottom = Math.max(edge, winH - elH - edge);
    } else {
      const fabSize = (window.innerWidth <= 768) ? 36 : 42;
      maxBottom = Math.max(10, winH - fabSize - 10);
    }
    const clampedBottom = Math.min(maxBottom, Math.max(edge, bottomPx));

    element.style.setProperty("bottom", `${clampedBottom}px`, "important");
    element.style.setProperty("top", "auto", "important");

    if (shouldSave) {
      GM_setValue(storageKey, { bottom: fitElement ? clampedBottom : bottomPx, side: currentSide });
    }
  };

  element.__adblockSnap = {
    applyHorizontal,
    setBottomPosition,
    getSide: () => currentSide
  };

  applyHorizontal(currentSide);
  setBottomPosition(initialBottom, false);
  if (typeof options.onSideChange === "function") options.onSideChange(currentSide);

  window.addEventListener("resize", () => {
    if (element.dataset.adblockMaximized === "1") return;
    applyHorizontal(currentSide);
    const pos = GM_getValue(storageKey, null);
    const bot = (pos && typeof pos.bottom === 'number') ? pos.bottom : initialBottom;
    setBottomPosition(bot, false);
    if (!options.skipCollision) resolveFabCollision();
  });

  // 터치 제스처 스크롤 방지 및 커서 스타일
  handle.style.setProperty("touch-action", "none", "important");
  handle.style.setProperty("user-select", "none", "important");
  handle.style.cursor = "grab";

  let isDragging = false;
  let hasMoved = false;
  let startX = 0, startY = 0;
  let initialLeft = 0, dragStartBottom = 0;
  let activePointerId = null;

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (options.ignoreSelector && e.target && e.target.closest && e.target.closest(options.ignoreSelector)) return;
    if (element.dataset.adblockMaximized === "1") {
      if (typeof options.onExitMaximize === "function") options.onExitMaximize();
      else return;
    }

    const rect = element.getBoundingClientRect();
    const winH = window.innerHeight;
    startX = e.clientX;
    startY = e.clientY;
    initialLeft = rect.left;
    dragStartBottom = winH - rect.bottom;
    isDragging = true;
    hasMoved = false;
    activePointerId = e.pointerId;

    try {
      handle.setPointerCapture(e.pointerId);
    } catch (err) {}

    handle.style.cursor = "grabbing";

    const onPointerMove = (moveEvent) => {
      if (!isDragging || moveEvent.pointerId !== activePointerId) return;

      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (!hasMoved && Math.hypot(dx, dy) > 5) {
        hasMoved = true;
      }

      if (hasMoved) {
        const winW = window.innerWidth;
        const curWinH = window.innerHeight;
        const elW = rect.width;
        const elH = rect.height;

        let curLeft = initialLeft + dx;
        let curBottom = dragStartBottom - dy; // 아래로 드래그 시 dy > 0 -> bottom 감소, 위로 드래그 시 dy < 0 -> bottom 증가

        curLeft = Math.max(edge, Math.min(winW - elW - edge, curLeft));
        curBottom = Math.max(edge, Math.min(curWinH - elH - edge, curBottom));

        element.style.setProperty("left", `${curLeft}px`, "important");
        element.style.setProperty("bottom", `${curBottom}px`, "important");
        element.style.setProperty("right", "auto", "important");
        element.style.setProperty("top", "auto", "important");
      }
    };

    const onPointerUp = (upEvent) => {
      if (!isDragging || (upEvent && upEvent.pointerId !== activePointerId)) return;
      isDragging = false;
      activePointerId = null;

      handle.removeEventListener("pointermove", onPointerMove);
      handle.removeEventListener("pointerup", onPointerUp);
      handle.removeEventListener("pointercancel", onPointerUp);

      handle.style.cursor = "grab";

      if (hasMoved) {
        const curRect = element.getBoundingClientRect();
        const winW = window.innerWidth;
        const curWinH = window.innerHeight;
        const centerX = curRect.left + curRect.width / 2;

        // 화면 절반(50%) 기준 좌/우 스냅 결정
        const newSide = (centerX < winW / 2) ? 'left' : 'right';
        applyHorizontal(newSide);
        if (typeof options.onSideChange === "function") options.onSideChange(newSide);

        const finalBottom = Math.max(edge, Math.min(curWinH - curRect.height - edge, curWinH - curRect.bottom));
        setBottomPosition(finalBottom, true);

        if (!options.skipCollision) resolveFabCollision();

        // 클릭 이벤트 오발동 방지
        const captureClick = (clickEvent) => {
          clickEvent.stopPropagation();
          clickEvent.preventDefault();
          window.removeEventListener("click", captureClick, true);
        };
        window.addEventListener("click", captureClick, true);
      }
    };

    handle.addEventListener("pointermove", onPointerMove);
    handle.addEventListener("pointerup", onPointerUp);
    handle.addEventListener("pointercancel", onPointerUp);
  };

  handle.addEventListener("pointerdown", onPointerDown);

  if (!options.skipCollision) {
    setTimeout(resolveFabCollision, 200);
  }
}

function getBookmarkConfigs() {
  try {
    const data = GM_getValue("adblocker_bookmarks", null);
    if (data && typeof data === "object") return data;
  } catch (e) {}
  return { bookmarks: {} };
}

function setBookmarkConfigsLocal(data) {
  try {
    GM_setValue("adblocker_bookmarks", data);
  } catch (e) {}
}

async function syncBookmarksToGist(data) {
  const gistConfig = getGistConfig();
  if (!gistConfig || !gistConfig.gistId || !gistConfig.token || typeof useGist !== "function") {
    return false;
  }
  try {
    const { set } = useGist(
      gistConfig.gistId,
      gistConfig.token,
      gistConfig.bookmarkFileName || "ad_selector_bookmarks.json"
    );
    await set(data);
    return true;
  } catch (err) {
    console.error("[Bookmark] Gist 동기화 실패:", err);
    return false;
  }
}

async function fetchBookmarksFromGist() {
  const gistConfig = getGistConfig();
  if (!gistConfig || !gistConfig.gistId || !gistConfig.token || typeof useGist !== "function") {
    return getBookmarkConfigs();
  }
  try {
    const { get } = useGist(
      gistConfig.gistId,
      gistConfig.token,
      gistConfig.bookmarkFileName || "ad_selector_bookmarks.json"
    );
    const data = await get();
    if (data && typeof data === "object" && data.bookmarks) {
      setBookmarkConfigsLocal(data);
      return data;
    }
  } catch (err) {
    console.warn("[Bookmark] Gist 데이터 가져오기 실패, 로컬 캐시 사용:", err);
  }
  return getBookmarkConfigs();
}

function resolveBookmarkUrl(rawPath, domainKey = "") {
  if (!rawPath || typeof rawPath !== "string") {
    return window.location.href;
  }
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    return window.location.origin + (trimmed.startsWith("/") ? trimmed : "/" + trimmed);
  }

  try {
    const urlObj = new URL(trimmed);
    const targetHost = urlObj.hostname.replace(/^www\./, "").toLowerCase();
    const curHost = window.location.hostname.replace(/^www\./, "").toLowerCase();

    // 1. 동일 호스트
    if (targetHost === curHost) {
      return window.location.origin + urlObj.pathname + urlObj.search + urlObj.hash;
    }

    // 2. domainKey가 와일드카드이고 둘 다 일치하는 경우
    if (domainKey && domainKey.includes("*") && isMatch(domainKey, targetHost) && isMatch(domainKey, curHost)) {
      return window.location.origin + urlObj.pathname + urlObj.search + urlObj.hash;
    }

    // 3. 넘버링 도메인 패턴이 서로 일치하는 경우 (예: hello033.com vs hello034.com)
    if (hasNumericDomain(targetHost) && hasNumericDomain(curHost)) {
      const targetPattern = getBookmarkDomainKey(targetHost);
      const curPattern = getBookmarkDomainKey(curHost);
      if (targetPattern && targetPattern === curPattern) {
        return window.location.origin + urlObj.pathname + urlObj.search + urlObj.hash;
      }
    }

    return trimmed;
  } catch (e) {
    return trimmed;
  }
}

function getBookmarkDomainKey(hostname = window.location.hostname) {
  const clean = hostname.replace(/^www\./, "").toLowerCase();
  if (hasNumericDomain(clean)) {
    return getWildcardDomain(clean);
  }
  return clean;
}

function getBookmarksForCurrentSite(data) {
  const curHost = window.location.hostname.replace(/^www\./, "").toLowerCase();
  const all = (data && data.bookmarks) ? data.bookmarks : {};
  const results = [];

  for (const [key, list] of Object.entries(all)) {
    if (!Array.isArray(list)) continue;
    if (key === curHost || (key.includes("*") && isMatch(key, curHost))) {
      for (const item of list) {
        results.push({ ...item, domainKey: key });
      }
    }
  }
  return results.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

async function addBookmark(title, memo = "", urlPath = "") {
  const data = getBookmarkConfigs();
  if (!data.bookmarks) data.bookmarks = {};

  const domainKey = getBookmarkDomainKey();
  if (!Array.isArray(data.bookmarks[domainKey])) {
    data.bookmarks[domainKey] = [];
  }

  let finalPath = (urlPath || "").trim();
  if (!finalPath) {
    finalPath = window.location.pathname + window.location.search + window.location.hash;
  } else if (finalPath.startsWith("http://") || finalPath.startsWith("https://")) {
    try {
      const u = new URL(finalPath);
      const uHost = u.hostname.replace(/^www\./, "").toLowerCase();
      const curHost = window.location.hostname.replace(/^www\./, "").toLowerCase();
      if (uHost === curHost || (domainKey && domainKey.includes("*") && isMatch(domainKey, uHost)) || (hasNumericDomain(uHost) && hasNumericDomain(curHost) && getBookmarkDomainKey(uHost) === domainKey)) {
        finalPath = u.pathname + u.search + u.hash;
      }
    } catch (e) {}
  }

  const newBm = {
    id: "bm_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
    title: (title || document.title || "새 북마크").trim(),
    memo: (memo || "").trim(),
    path: finalPath,
    createdAt: Date.now()
  };

  data.bookmarks[domainKey].unshift(newBm);
  setBookmarkConfigsLocal(data);

  syncBookmarksToGist(data).then(ok => {
    if (ok && typeof Toast !== "undefined" && Toast.show) {
      Toast.show("🔖 북마크가 Gist에 동기화되었습니다.");
    }
  });

  return newBm;
}

async function updateBookmark(id, newTitle, newMemo = "", newUrlPath = null) {
  const data = getBookmarkConfigs();
  if (!data.bookmarks) return;

  let found = false;
  for (const list of Object.values(data.bookmarks)) {
    if (!Array.isArray(list)) continue;
    const target = list.find(item => item.id === id);
    if (target) {
      target.title = (newTitle || "").trim();
      target.memo = (newMemo || "").trim();
      if (newUrlPath !== null && typeof newUrlPath === "string" && newUrlPath.trim()) {
        let normPath = newUrlPath.trim();
        if (normPath.startsWith("http://") || normPath.startsWith("https://")) {
          try {
            const u = new URL(normPath);
            const uHost = u.hostname.replace(/^www\./, "").toLowerCase();
            const curHost = window.location.hostname.replace(/^www\./, "").toLowerCase();
            const curDomainKey = getBookmarkDomainKey();
            if (uHost === curHost || (curDomainKey && curDomainKey.includes("*") && isMatch(curDomainKey, uHost)) || (hasNumericDomain(uHost) && hasNumericDomain(curHost) && getBookmarkDomainKey(uHost) === curDomainKey)) {
              normPath = u.pathname + u.search + u.hash;
            }
          } catch (e) {}
        }
        target.path = normPath;
      }
      target.updatedAt = Date.now();
      found = true;
      break;
    }
  }

  if (found) {
    setBookmarkConfigsLocal(data);
    syncBookmarksToGist(data).then(ok => {
      if (ok && typeof Toast !== "undefined" && Toast.show) {
        Toast.show("✏️ 북마크가 수정되었습니다.");
      }
    });
  }
}

async function deleteBookmark(id) {
  const data = getBookmarkConfigs();
  if (!data.bookmarks) return;

  let found = false;
  for (const [key, list] of Object.entries(data.bookmarks)) {
    if (!Array.isArray(list)) continue;
    const initialLen = list.length;
    data.bookmarks[key] = list.filter(item => item.id !== id);
    if (data.bookmarks[key].length !== initialLen) {
      found = true;
      if (data.bookmarks[key].length === 0) {
        delete data.bookmarks[key];
      }
      break;
    }
  }

  if (found) {
    setBookmarkConfigsLocal(data);
    syncBookmarksToGist(data).then(ok => {
      if (ok && typeof Toast !== "undefined" && Toast.show) {
        Toast.show("🗑️ 북마크가 삭제되었습니다.");
      }
    });
  }
}

function initBookmarkWidget() {
  if (window.top !== window.self) return;
  if (document.getElementById("adblock-bookmark-ui-group")) return;

  if (!document.getElementById("adblock-bookmark-styles")) {
    const styleEl = document.createElement("style");
    styleEl.id = "adblock-bookmark-styles";
    styleEl.textContent = `
      #adblock-bookmark-ui-group {
        position: fixed !important;
        z-index: 2147483648 !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-end !important;
        margin: 0 !important;
        padding: 0 !important;
        box-sizing: border-box !important;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        user-select: none !important;
      }
      #adblock-bookmark-ui-group * {
        box-sizing: border-box !important;
      }
      .adblock-bookmark-fab {
        width: 42px !important;
        height: 42px !important;
        border-radius: 50% !important;
        background: linear-gradient(135deg, #6366f1 0%, #4338ca 100%) !important;
        color: #ffffff !important;
        border: 1px solid rgba(255, 255, 255, 0.2) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important;
        cursor: grab !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        font-size: 18px !important;
        transition: transform 0.2s ease, background 0.2s ease !important;
        outline: none !important;
        margin: 0 !important;
        padding: 0 !important;
        float: none !important;
        line-height: 1 !important;
        position: relative !important;
        pointer-events: auto !important;
      }
      .adblock-bookmark-fab:hover {
        transform: scale(1.08) !important;
      }
      .adblock-bookmark-card {
        position: absolute !important;
        width: 320px !important;
        max-width: calc(100vw - 32px) !important;
        background: #18181b !important;
        color: #f4f4f5 !important;
        border: 1px solid rgba(255, 255, 255, 0.15) !important;
        border-radius: 12px !important;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6) !important;
        display: none;
        flex-direction: column !important;
        overflow: hidden !important;
        animation: adblockBookmarkFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }
      @keyframes adblockBookmarkFadeIn {
        from { opacity: 0; transform: scale(0.94); }
        to { opacity: 1; transform: scale(1); }
      }
      .adblock-bookmark-header {
        padding: 10px 14px !important;
        background: rgba(255, 255, 255, 0.05) !important;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1) !important;
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
      }
      .adblock-bookmark-header-title {
        font-weight: 600 !important;
        font-size: 13px !important;
        color: #a5b4fc !important;
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
      }
      .adblock-bookmark-header-badge {
        font-size: 11px !important;
        color: #71717a !important;
        font-family: monospace !important;
        max-width: 140px !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }
      .adblock-bookmark-close-btn {
        background: none !important;
        border: none !important;
        color: #a1a1aa !important;
        font-size: 16px !important;
        cursor: pointer !important;
        padding: 2px 6px !important;
        border-radius: 4px !important;
        line-height: 1 !important;
      }
      .adblock-bookmark-close-btn:hover {
        background: rgba(255, 255, 255, 0.1) !important;
        color: #ffffff !important;
      }
      .adblock-bookmark-add-area {
        padding: 10px 12px !important;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08) !important;
        background: rgba(99, 102, 241, 0.06) !important;
      }
      .adblock-bookmark-add-toggle-btn {
        width: 100% !important;
        padding: 7px 10px !important;
        background: #4f46e5 !important;
        color: #ffffff !important;
        border: 1px solid #6366f1 !important;
        border-radius: 6px !important;
        font-size: 12px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        transition: background 0.15s ease !important;
      }
      .adblock-bookmark-add-toggle-btn:hover {
        background: #4338ca !important;
      }
      .adblock-bookmark-add-form {
        display: flex !important;
        flex-direction: column !important;
        gap: 8px !important;
      }
      .adblock-bookmark-input {
        width: 100% !important;
        padding: 7px 10px !important;
        background: #09090b !important;
        border: 1px solid #3f3f46 !important;
        border-radius: 6px !important;
        color: #f4f4f5 !important;
        font-size: 12px !important;
        outline: none !important;
      }
      .adblock-bookmark-input:focus {
        border-color: #6366f1 !important;
        box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25) !important;
      }
      .adblock-bookmark-form-actions {
        display: flex !important;
        justify-content: space-between !important;
        align-items: center !important;
        gap: 6px !important;
      }
      .adblock-bookmark-btn-sm {
        padding: 5px 10px !important;
        font-size: 11px !important;
        border-radius: 4px !important;
        cursor: pointer !important;
        font-weight: 500 !important;
        border: none !important;
      }
      .adblock-bookmark-save-btn {
        background: #22c55e !important;
        color: #052e16 !important;
        font-weight: 600 !important;
      }
      .adblock-bookmark-cancel-btn {
        background: #27272a !important;
        color: #a1a1aa !important;
      }
      .adblock-bookmark-list {
        max-height: 280px !important;
        overflow-y: auto !important;
        padding: 6px 0 !important;
        margin: 0 !important;
        list-style: none !important;
      }
      .adblock-bookmark-list::-webkit-scrollbar {
        width: 5px !important;
      }
      .adblock-bookmark-list::-webkit-scrollbar-thumb {
        background: #3f3f46 !important;
        border-radius: 3px !important;
      }
      .adblock-bookmark-item {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        padding: 8px 12px !important;
        border-bottom: 1px solid rgba(255, 255, 255, 0.04) !important;
        transition: background 0.15s ease !important;
        gap: 8px !important;
      }
      .adblock-bookmark-item:hover {
        background: rgba(255, 255, 255, 0.05) !important;
      }
      .adblock-bookmark-title-link {
        flex: 1 !important;
        color: #e4e4e7 !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        text-decoration: none !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
        cursor: pointer !important;
      }
      .adblock-bookmark-title-link:hover {
        color: #a5b4fc !important;
        text-decoration: underline !important;
      }
      .adblock-bookmark-item-actions {
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
        flex-shrink: 0 !important;
      }
      .adblock-bookmark-action-btn {
        background: transparent !important;
        border: none !important;
        color: #71717a !important;
        cursor: pointer !important;
        font-size: 13px !important;
        padding: 2px 4px !important;
        border-radius: 4px !important;
        line-height: 1 !important;
        transition: color 0.15s ease, background 0.15s ease !important;
      }
      .adblock-bookmark-action-btn:hover {
        background: rgba(255, 255, 255, 0.1) !important;
        color: #ffffff !important;
      }
      .adblock-bookmark-action-delete:hover {
        color: #f87171 !important;
      }
      .adblock-bookmark-empty {
        padding: 24px 16px !important;
        text-align: center !important;
        color: #71717a !important;
        font-size: 12px !important;
        line-height: 1.5 !important;
      }
      @media screen and (max-width: 768px) {
        .adblock-bookmark-fab {
          width: 36px !important;
          height: 36px !important;
          font-size: 15px !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  const container = document.createElement("div");
  container.id = "adblock-bookmark-ui-group";

  const popupCard = document.createElement("div");
  popupCard.className = "adblock-bookmark-card";

  const fabBtn = document.createElement("button");
  fabBtn.className = "adblock-bookmark-fab";
  fabBtn.title = "🔖 북마크 (드래그하여 위치 이동)";
  fabBtn.innerHTML = "🔖";

  container.appendChild(popupCard);
  container.appendChild(fabBtn);

  const domainKey = getBookmarkDomainKey();

  const renderBookmarks = () => {
    const data = getBookmarkConfigs();
    const siteBookmarks = getBookmarksForCurrentSite(data);
    const openInNewTab = GM_getValue("adblocker_bookmark_open_new_tab", false);

    const currentUrl = window.location.href;
    const currentPath = window.location.pathname + window.location.search + window.location.hash;
    const existingBm = siteBookmarks.find(b => {
      if (b.path === currentPath || b.path === currentUrl) return true;
      const resolved = resolveBookmarkUrl(b.path, b.domainKey);
      if (resolved === currentUrl) return true;
      try {
        const rUrl = new URL(resolved);
        if (rUrl.pathname + rUrl.search + rUrl.hash === currentPath) return true;
      } catch (e) {}
      return false;
    });
    const isAlreadyBookmarked = !!existingBm;

    const defaultPathOrUrl = hasNumericDomain(window.location.hostname) ? currentPath : currentUrl;
    const initialUrl = isAlreadyBookmarked ? existingBm.path : defaultPathOrUrl;
    const initialTitle = isAlreadyBookmarked ? existingBm.title : (document.title || '');
    const initialMemo = isAlreadyBookmarked ? (existingBm.memo || '') : '';
    const actionBtnText = isAlreadyBookmarked ? '수정' : '저장';

    popupCard.innerHTML = `
      <div class="adblock-bookmark-header">
        <div class="adblock-bookmark-header-title">
          <span>🔖 북마크</span>
          <span style="font-size: 11px; background: #312e81; color: #c7d2fe; padding: 1px 6px; border-radius: 10px; font-weight: 600;">${siteBookmarks.length}</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="adblock-bookmark-header-badge" title="매칭 도메인: ${domainKey}">${domainKey}</span>
          <button class="adblock-bookmark-close-btn" title="닫기">&times;</button>
        </div>
      </div>
      <div class="adblock-bookmark-add-area">
        <div class="adblock-bookmark-add-form" style="display: flex;">
          <input type="text" class="adblock-bookmark-input" id="adblock-bm-new-url" placeholder="URL 입력 (예: https://... 또는 /path)" value="${initialUrl.replace(/"/g, '&quot;')}" />
          <input type="text" class="adblock-bookmark-input" id="adblock-bm-new-title" placeholder="북마크명 입력" value="${initialTitle.replace(/"/g, '&quot;')}" />
          <input type="text" class="adblock-bookmark-input" id="adblock-bm-new-memo" placeholder="비고/설명 (선택사항)" value="${initialMemo.replace(/"/g, '&quot;')}" />
          <div class="adblock-bookmark-form-actions">
            <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: #a1a1aa; cursor: pointer; user-select: none;">
              <input type="checkbox" id="adblock-bm-newtab-chk" style="width: 14px; height: 14px; accent-color: #6366f1; cursor: pointer; margin: 0;" ${openInNewTab ? 'checked' : ''} />
              <span>새 탭으로 열기</span>
            </label>
            <div style="display: flex; gap: 6px;">
              <button class="adblock-bookmark-btn-sm adblock-bookmark-cancel-btn" id="adblock-bm-add-cancel">취소</button>
              <button class="adblock-bookmark-btn-sm adblock-bookmark-save-btn" id="adblock-bm-add-save">${actionBtnText}</button>
            </div>
          </div>
        </div>
      </div>
      <ul class="adblock-bookmark-list">
        ${siteBookmarks.length === 0 ? `
          <li class="adblock-bookmark-empty">
            등록된 북마크가 없습니다.<br/>
            상단의 폼에서 북마크를 등록해보세요!
          </li>
        ` : siteBookmarks.map(bm => `
          <li class="adblock-bookmark-item" data-bm-id="${bm.id}">
            <div class="adblock-bookmark-info-col" style="flex: 1; min-width: 0; cursor: pointer;">
              <div class="adblock-bookmark-title-link" title="${resolveBookmarkUrl(bm.path, bm.domainKey)} (클릭 시 이동)">${bm.title.replace(/</g, '&lt;')}</div>
              ${bm.memo ? `<div class="adblock-bookmark-memo-text" style="font-size: 11px; color: #a1a1aa; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${bm.memo.replace(/"/g, '&quot;')}">${bm.memo.replace(/</g, '&lt;')}</div>` : ''}
            </div>
            <div class="adblock-bookmark-item-actions">
              <button class="adblock-bookmark-action-btn adblock-bookmark-action-edit" title="북마크 수정">✏️</button>
              <button class="adblock-bookmark-action-btn adblock-bookmark-action-delete" title="북마크 삭제">🗑️</button>
            </div>
          </li>
        `).join('')}
      </ul>
    `;

    popupCard.querySelector(".adblock-bookmark-close-btn").onclick = () => {
      popupCard.style.display = "none";
    };

    const addForm = popupCard.querySelector(".adblock-bookmark-add-form");
    const newUrlInput = popupCard.querySelector("#adblock-bm-new-url");
    const newTitleInput = popupCard.querySelector("#adblock-bm-new-title");
    const newMemoInput = popupCard.querySelector("#adblock-bm-new-memo");
    const newTabChk = popupCard.querySelector("#adblock-bm-newtab-chk");

    if (newTabChk) {
      newTabChk.onchange = (e) => {
        GM_setValue("adblocker_bookmark_open_new_tab", e.target.checked);
      };
    }

    popupCard.querySelector("#adblock-bm-add-cancel").onclick = () => {
      newUrlInput.value = isAlreadyBookmarked ? existingBm.path : defaultPathOrUrl;
      newTitleInput.value = isAlreadyBookmarked ? existingBm.title : (document.title || "");
      newMemoInput.value = isAlreadyBookmarked ? (existingBm.memo || "") : "";
    };

    const handleSaveNew = async () => {
      const url = newUrlInput.value.trim();
      const title = newTitleInput.value.trim();
      const memo = newMemoInput.value.trim();
      if (!url) {
        alert("URL을 입력해주세요.");
        return;
      }
      if (!title) {
        alert("북마크명을 입력해주세요.");
        return;
      }
      if (isAlreadyBookmarked) {
        await updateBookmark(existingBm.id, title, memo, url);
      } else {
        await addBookmark(title, memo, url);
      }
      renderBookmarks();
    };

    popupCard.querySelector("#adblock-bm-add-save").onclick = handleSaveNew;
    const handleKeydownNew = (e) => {
      if (e.key === "Enter") handleSaveNew();
      if (e.key === "Escape") {
        newUrlInput.value = isAlreadyBookmarked ? existingBm.path : defaultPathOrUrl;
        newTitleInput.value = isAlreadyBookmarked ? existingBm.title : (document.title || "");
        newMemoInput.value = isAlreadyBookmarked ? (existingBm.memo || "") : "";
      }
    };
    newUrlInput.onkeydown = handleKeydownNew;
    newTitleInput.onkeydown = handleKeydownNew;
    newMemoInput.onkeydown = handleKeydownNew;

    popupCard.querySelectorAll(".adblock-bookmark-item").forEach(itemEl => {
      const bmId = itemEl.getAttribute("data-bm-id");
      const targetBm = siteBookmarks.find(b => b.id === bmId);
      if (!targetBm) return;

      const infoCol = itemEl.querySelector(".adblock-bookmark-info-col");
      infoCol.onclick = () => {
        const targetUrl = resolveBookmarkUrl(targetBm.path, targetBm.domainKey);

        if (GM_getValue("adblocker_bookmark_open_new_tab", false)) {
          if (typeof GM_openInTab !== "undefined") {
            GM_openInTab(targetUrl, { active: false, insert: true });
          } else {
            window.open(targetUrl, "_blank");
          }
        } else {
          window.location.href = targetUrl;
        }
      };

      const editBtn = itemEl.querySelector(".adblock-bookmark-action-edit");
      editBtn.onclick = (e) => {
        e.stopPropagation();
        itemEl.innerHTML = `
          <div style="display: flex; flex-direction: column; gap: 6px; width: 100%;">
            <input type="text" class="adblock-bookmark-input bm-edit-url" style="padding: 4px 8px; font-size: 11px;" placeholder="URL 입력" value="${(targetBm.path || '').replace(/"/g, '&quot;')}" />
            <input type="text" class="adblock-bookmark-input bm-edit-title" style="padding: 4px 8px; font-size: 11px;" placeholder="북마크명" value="${targetBm.title.replace(/"/g, '&quot;')}" />
            <input type="text" class="adblock-bookmark-input bm-edit-memo" style="padding: 4px 8px; font-size: 11px;" placeholder="비고/설명 (선택)" value="${(targetBm.memo || '').replace(/"/g, '&quot;')}" />
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
              <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: #a1a1aa; cursor: pointer; user-select: none;">
                <input type="checkbox" class="adblock-bm-edit-newtab-chk" style="width: 14px; height: 14px; accent-color: #6366f1; cursor: pointer; margin: 0;" ${GM_getValue("adblocker_bookmark_open_new_tab", false) ? 'checked' : ''} />
                <span>새 탭으로 열기</span>
              </label>
              <div style="display: flex; gap: 6px;">
                <button class="adblock-bookmark-btn-sm adblock-bookmark-cancel-btn" style="padding: 3px 8px;">취소</button>
                <button class="adblock-bookmark-btn-sm adblock-bookmark-save-btn" style="padding: 3px 8px;">저장</button>
              </div>
            </div>
          </div>
        `;
        const editUrlInput = itemEl.querySelector(".bm-edit-url");
        const editTitleInput = itemEl.querySelector(".bm-edit-title");
        const editMemoInput = itemEl.querySelector(".bm-edit-memo");
        const editNewTabChk = itemEl.querySelector(".adblock-bm-edit-newtab-chk");
        if (editNewTabChk) {
          editNewTabChk.onchange = (ev) => {
            GM_setValue("adblocker_bookmark_open_new_tab", ev.target.checked);
          };
        }
        editUrlInput.focus();
        editUrlInput.select();

        const saveEdit = async () => {
          const valUrl = editUrlInput.value.trim();
          const valTitle = editTitleInput.value.trim();
          const valMemo = editMemoInput.value.trim();
          if (!valUrl) {
            alert("URL을 입력해주세요.");
            return;
          }
          if (!valTitle) {
            alert("북마크명을 입력해주세요.");
            return;
          }
          if (valTitle !== targetBm.title || valMemo !== (targetBm.memo || "") || valUrl !== targetBm.path) {
            await updateBookmark(targetBm.id, valTitle, valMemo, valUrl);
          }
          renderBookmarks();
        };

        itemEl.querySelector(".adblock-bookmark-save-btn").onclick = saveEdit;
        itemEl.querySelector(".adblock-bookmark-cancel-btn").onclick = () => renderBookmarks();
        const handleKeydownEdit = (ev) => {
          if (ev.key === "Enter") saveEdit();
          if (ev.key === "Escape") renderBookmarks();
        };
        editUrlInput.onkeydown = handleKeydownEdit;
        editTitleInput.onkeydown = handleKeydownEdit;
        editMemoInput.onkeydown = handleKeydownEdit;
      };

      const deleteBtn = itemEl.querySelector(".adblock-bookmark-action-delete");
      deleteBtn.onclick = async (e) => {
        e.stopPropagation();
        if (confirm(`'${targetBm.title}' 북마크를 삭제하시겠습니까?`)) {
          await deleteBookmark(targetBm.id);
          renderBookmarks();
        }
      };
    });
  };

  fabBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isVisible = popupCard.style.display === "flex";
    if (isVisible) {
      popupCard.style.display = "none";
    } else {
      renderBookmarks();
      const rect = container.getBoundingClientRect();
      const cardHeight = 360;
      const cardWidth = 320;

      if (rect.top < cardHeight && window.innerHeight - rect.bottom > cardHeight) {
        popupCard.style.top = "50px";
        popupCard.style.bottom = "auto";
      } else {
        popupCard.style.bottom = "50px";
        popupCard.style.top = "auto";
      }

      if (rect.left < cardWidth && window.innerWidth - rect.right > cardWidth) {
        popupCard.style.left = "0";
        popupCard.style.right = "auto";
      } else {
        popupCard.style.right = "0";
        popupCard.style.left = "auto";
      }

      popupCard.style.display = "flex";
    }
  });

  document.addEventListener("click", (e) => {
    if (!container.contains(e.target)) {
      popupCard.style.display = "none";
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && popupCard.style.display === "flex") {
      popupCard.style.display = "none";
    }
  });

  const targetParent = document.body || document.documentElement;
  if (targetParent) {
    targetParent.appendChild(container);
  }

  makeElementDraggable(container, fabBtn, "adblock_bookmark_fab_position", { defaultSide: 'right', margin: 10, defaultBottom: 20 });

  fetchBookmarksFromGist().then(() => {
    if (popupCard.style.display === "flex") {
      renderBookmarks();
    }
  });
}

function showGistConfigModal(onSaved) {
  const existing = document.getElementById("adblock-gist-modal");
  if (existing) existing.remove();

  const currentConfig = getGistConfig();

  const modalContainer = document.createElement("div");
  modalContainer.id = "adblock-gist-modal";
  modalContainer.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 1000005;
    width: 420px;
    max-width: calc(100vw - 32px);
    background: #18181b;
    color: #f4f4f5;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
    overflow: hidden;
    box-sizing: border-box;
  `;

  modalContainer.innerHTML = `
    <div style="padding: 12px 16px; background: rgba(255, 255, 255, 0.05); border-bottom: 1px solid rgba(255, 255, 255, 0.1); display: flex; justify-content: space-between; align-items: center; user-select: none;">
      <span style="font-weight: 600; font-size: 13px; color: #ff9800;">⚙️ GitHub Gist 동기화 설정</span>
      <button id="adblock-gist-close" style="background: none; border: none; color: #a1a1aa; font-size: 18px; cursor: pointer; padding: 0 4px; line-height: 1;" title="닫기">&times;</button>
    </div>
    <div style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
      <div style="font-size: 11px; color: #a1a1aa; line-height: 1.4; background: rgba(255, 152, 0, 0.1); border: 1px solid rgba(255, 152, 0, 0.2); padding: 8px 10px; border-radius: 6px;">
        💡 룰 데이터를 동기화할 본인의 GitHub Gist ID와 Personal Access Token을 입력해주세요. (토큰 권한: gist)
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">Gist ID (필수):</label>
        <input type="text" id="adblock-gist-id-input" placeholder="예: abf07974131992ec7b992a09ab8da6f6" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #4ade80; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.gistId || ''}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">GitHub Token (필수):</label>
        <input type="text" id="adblock-gist-token-input" placeholder="예: ghp_xxxxxxxxxxxxxxxxxxxx" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #ffab40; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.token || ''}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">선택자 파일명:</label>
        <input type="text" id="adblock-gist-file-input" placeholder="ad_selector_list.json" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.fileName || 'ad_selector_list.json'}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">블랙리스트 파일명:</label>
        <input type="text" id="adblock-gist-blacklist-file-input" placeholder="ad_selector_blacklist.json" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.blackListFileName || 'ad_selector_blacklist.json'}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">로그인설정 파일명:</label>
        <input type="text" id="adblock-gist-auth-file-input" placeholder="ad_selector_auth.json" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.authFileName || 'ad_selector_auth.json'}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">북마크 파일명:</label>
        <input type="text" id="adblock-gist-bookmark-file-input" placeholder="ad_selector_bookmarks.json" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.bookmarkFileName || 'ad_selector_bookmarks.json'}" />
      </div>
      <div>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">토글 스위치 파일명:</label>
        <input type="text" id="adblock-gist-toggle-file-input" placeholder="ad_selector_toggles.json" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="${currentConfig.toggleFileName || 'ad_selector_toggles.json'}" />
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
        <button id="adblock-gist-open-url" style="padding: 6px 12px; background: rgba(59, 130, 246, 0.15); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: 500;">🔗 Gist 바로가기</button>
        <div style="display: flex; gap: 8px;">
          <button id="adblock-gist-cancel" style="padding: 6px 14px; background: #27272a; color: #d4d4d8; border: 1px solid #3f3f46; border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: 500;">취소</button>
          <button id="adblock-gist-save" style="padding: 6px 16px; background: #ff9800; color: #09090b; font-weight: 600; border: none; border-radius: 6px; font-size: 12px; cursor: pointer;">저장 및 동기화</button>
        </div>
      </div>
    </div>
  `;

  (document.body || document.documentElement).appendChild(modalContainer);

  const close = () => modalContainer.remove();

  modalContainer.querySelector("#adblock-gist-close").onclick = close;
  modalContainer.querySelector("#adblock-gist-cancel").onclick = close;

  modalContainer.querySelector("#adblock-gist-open-url").onclick = () => {
    const gistId = modalContainer.querySelector("#adblock-gist-id-input").value.trim() || currentConfig.gistId;
    if (!gistId) {
      alert("Gist ID가 입력되지 않았습니다.");
      return;
    }
    window.open(`https://gist.github.com/${gistId}`, "_blank");
  };

  modalContainer.querySelector("#adblock-gist-save").onclick = () => {
    const gistId = modalContainer.querySelector("#adblock-gist-id-input").value.trim();
    const token = modalContainer.querySelector("#adblock-gist-token-input").value.trim();
    const fileName = modalContainer.querySelector("#adblock-gist-file-input").value.trim() || "ad_selector_list.json";
    const blackListFileName = modalContainer.querySelector("#adblock-gist-blacklist-file-input").value.trim() || "ad_selector_blacklist.json";
    const authFileName = modalContainer.querySelector("#adblock-gist-auth-file-input").value.trim() || "ad_selector_auth.json";
    const bookmarkFileName = modalContainer.querySelector("#adblock-gist-bookmark-file-input").value.trim() || "ad_selector_bookmarks.json";
    const toggleFileName = modalContainer.querySelector("#adblock-gist-toggle-file-input").value.trim() || "ad_selector_toggles.json";

    if (!gistId || !token) {
      alert("Gist ID와 GitHub Token은 필수 입력 항목입니다.");
      return;
    }

    setGistConfig({
      gistId,
      token,
      fileName,
      blackListFileName,
      authFileName,
      bookmarkFileName,
      toggleFileName
    });

    close();
    Toast.show("Gist 설정이 저장되었습니다. 동기화를 위해 페이지를 새로고침합니다.");
    if (onSaved) onSaved();
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  };
}

function getImageBlurHost() {
  let host = "";
  try {
    if (window.top && window.top.location && window.top.location.hostname) {
      host = window.top.location.hostname;
    }
  } catch (e) {
    if (document.referrer) {
      try {
        const refUrl = new URL(document.referrer);
        host = refUrl.hostname;
      } catch (err) {}
    }
  }
  if (!host && window.location && window.location.hostname) {
    host = window.location.hostname;
  }
  if (!host) host = "global";

  const base = getBaseDomain(host);
  if (base) {
    host = base;
  }
  if (typeof getWildcardDomain === "function") {
    host = getWildcardDomain(host);
  }
  return host;
}

function getImageBlurStorageKey() {
  return "adblock_image_blur_enabled_" + getImageBlurHost();
}

function updateImageBlurButtonUI(enabled) {
  const blurBtn = document.getElementById("adblock-image-blur-btn");
  if (blurBtn) {
    blurBtn.textContent = enabled ? "🖼️ 이미지 블러 ON" : "🖼️ 이미지 블러 OFF";
    blurBtn.style.backgroundColor = enabled ? "#22c55e" : "#eab308";
    blurBtn.style.borderColor = enabled ? "#4ade80" : "#fde047";
    blurBtn.style.color = "#09090b";
  }
}

function isImageBlurEnabled() {
  if (checkIsBlacklisted()) {
    return false;
  }

  const currentHost = getImageBlurHost();
  const rawHostname = (window.location && window.location.hostname) ? window.location.hostname : "";

  // 1. Gist 동기화 캐시(cachedRules)에서 현재 도메인의 blur 상태 확인
  try {
    const cachedRules = GM_getValue("cachedRules", []);
    if (Array.isArray(cachedRules)) {
      const matchedRule = cachedRules.find(r => {
        if (!r || !r.host) return false;
        const normHost = normalizeDomain(r.host);
        const normCurrent = normalizeDomain(currentHost);
        const normRaw = normalizeDomain(rawHostname);
        if (normHost === normCurrent || normHost === normRaw) return true;
        if (typeof isMatch === 'function' && (isMatch(normHost, normCurrent) || isMatch(normHost, normRaw))) return true;
        return false;
      });

      if (matchedRule && typeof matchedRule.imageBlurDisabled === "boolean") {
        return !matchedRule.imageBlurDisabled;
      }
    }
  } catch (e) {}

  // 2. 통합 베이스 도메인 로컬 스토리지 확인
  const baseKey = "adblock_image_blur_enabled_" + currentHost;
  const baseVal = GM_getValue(baseKey, null);
  if (baseVal !== null) {
    return !!baseVal;
  }

  // 3. 이전 버전 호환성 (raw hostname 키)
  if (rawHostname && rawHostname !== currentHost) {
    const legacyKey = "adblock_image_blur_enabled_" + rawHostname;
    const legacyVal = GM_getValue(legacyKey, null);
    if (legacyVal !== null) {
      return !!legacyVal;
    }
  }

  // 4. 기본값: 비활성화 (false)
  return false;
}

function applyImageBlurStyle(enabled) {
  if (checkIsBlacklisted()) {
    enabled = false;
  }

  let style = document.getElementById("adblock-image-blur-style");
  if (enabled) {
    if (!style) {
      style = document.createElement("style");
      style.id = "adblock-image-blur-style";
      style.textContent = `
        img:not(#adblock-ui-group img):not(.adblock-ui-fab-toggle img),
        picture:not(#adblock-ui-group picture),
        video:not(#adblock-ui-group video),
        canvas:not(#adblock-ui-group canvas),
        [style*="background-image"]:not(#adblock-ui-group *),
        [style*="background: url"]:not(#adblock-ui-group *),
        [style*="background:url"]:not(#adblock-ui-group *) {
          filter: blur(14px) !important;
          -webkit-filter: blur(14px) !important;
          transition: filter 0.2s ease-in-out, -webkit-filter 0.2s ease-in-out !important;
        }
        .adblock-blur-hovered,
        .adblock-blur-hovered *,
        img.adblock-blur-hovered,
        picture.adblock-blur-hovered,
        video.adblock-blur-hovered,
        canvas.adblock-blur-hovered,
        img:not(#adblock-ui-group img):not(.adblock-ui-fab-toggle img):hover,
        picture:not(#adblock-ui-group picture):hover,
        video:not(#adblock-ui-group video):hover,
        canvas:not(#adblock-ui-group canvas):hover,
        [style*="background-image"]:not(#adblock-ui-group *):hover,
        [style*="background: url"]:not(#adblock-ui-group *):hover,
        [style*="background:url"]:not(#adblock-ui-group *):hover {
          filter: none !important;
          -webkit-filter: none !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }

    if (!window.__adblockBlurEventsBound) {
      window.__adblockBlurEventsBound = true;
      let lastHoveredSet = new Set();

      const updateBlurHoverState = (e) => {
        if (!isImageBlurEnabled()) return;

        let targetEls = [];
        try {
          if (document.elementsFromPoint) {
            targetEls = document.elementsFromPoint(e.clientX, e.clientY) || [];
          }
        } catch (err) {}

        const currentSet = new Set();

        targetEls.forEach(el => {
          if (!el || el.closest("#adblock-ui-group")) return;

          if (el.matches("img, picture, video, canvas, [style*='background-image'], [style*='background:']")) {
            currentSet.add(el);
          }
          const childImg = el.querySelector("img, picture, video, canvas, [style*='background-image'], [style*='background:']");
          if (childImg) {
            currentSet.add(childImg);
          }
        });

        lastHoveredSet.forEach(el => {
          if (!currentSet.has(el)) {
            el.classList.remove("adblock-blur-hovered");
          }
        });

        currentSet.forEach(el => {
          el.classList.add("adblock-blur-hovered");
        });

        lastHoveredSet = currentSet;
      };

      document.addEventListener("mousemove", updateBlurHoverState, { capture: true, passive: true });
    }
  } else {
    if (style) style.remove();
    document.querySelectorAll(".adblock-blur-hovered").forEach(el => el.classList.remove("adblock-blur-hovered"));
  }
}

// 극초기 자동 실행
applyImageBlurStyle(isImageBlurEnabled());

window.__adblock_toggleImageBlur = async function() {
  const nextState = !isImageBlurEnabled();
  const currentHost = getImageBlurHost();
  const storageKey = getImageBlurStorageKey();

  // 1. 로컬 스토리지 즉시 반영 & UI/스타일 갱신
  GM_setValue(storageKey, nextState);
  applyImageBlurStyle(nextState);
  updateImageBlurButtonUI(nextState);
  if (typeof refreshAdblockMenuCommands === 'function') refreshAdblockMenuCommands();

  if (typeof Toast !== "undefined" && Toast.show) {
    Toast.show(nextState ? "이미지 80% 블러 모드가 켜졌습니다. (Hover 시 원본 보기)" : "이미지 블러 모드가 꺼졌습니다.");
  }

  // 2. Gist 및 cachedRules에 imageBlurDisabled 동기화
  try {
    let rules = GM_getValue("cachedRules", []);
    if (!Array.isArray(rules)) rules = [];

    const normTarget = normalizeDomain(currentHost);
    let targetRule = rules.find(r => {
      if (!r || !r.host) return false;
      const normHost = normalizeDomain(r.host);
      return normHost === normTarget || (typeof isMatch === 'function' && isMatch(normHost, normTarget));
    });

    if (!targetRule) {
      targetRule = {
        host: currentHost,
        selectorList: [],
        displayNoneSelectorList: [],
        customStyleList: [],
        blockedUrlPatterns: [],
        shortcuts: [],
        imageBlurDisabled: !nextState
      };
      rules.push(targetRule);
    } else {
      targetRule.imageBlurDisabled = !nextState;
    }

    GM_setValue("cachedRules", rules);

    if (typeof rulesArray !== "undefined" && Array.isArray(rulesArray)) {
      const idx = rulesArray.findIndex(r => r && normalizeDomain(r.host) === normTarget);
      if (idx >= 0) {
        rulesArray[idx].imageBlurDisabled = !nextState;
      } else {
        rulesArray.push(targetRule);
      }
    }

    const gistConfig = typeof getGistConfig === "function" ? getGistConfig() : null;
    if (gistConfig && gistConfig.gistId && gistConfig.token && typeof useGist === "function") {
      const { set } = useGist(
        gistConfig.gistId,
        gistConfig.token,
        gistConfig.fileName || "ad_selector_list.json"
      );
      await set(rules);
    }
  } catch (err) {
    console.error("[Adblocker] 이미지 블러 Gist 동기화 중 오류:", err);
  }
};

function makeButtonGroups({ handleManualClick, handlePickerCoverClick, handlePickerHideClick, handleStyleInjectClick, handleSelectValueClick, handleShortcutClick, handleShortcutFnClick, handleBlacklistClick, handleUrlBlockClick, handleDeleteListClick, handleHideReleaseClick, handleGistConfigClick, isBlacklisted = false }) {
  if (!document.getElementById('adblock-responsive-style')) {
    const responsiveStyle = document.createElement('style');
    responsiveStyle.id = 'adblock-responsive-style';
    responsiveStyle.textContent = `
      #adblock-modal-info, #adblock-selector-modal {
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
      }
      #adblock-modal-candidate-select {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        height: 38px !important;
        line-height: 1.4 !important;
        padding: 6px 30px 6px 10px !important;
        background-color: #09090b !important;
        color: #4ade80 !important;
        border: 1px solid #3f3f46 !important;
        border-radius: 6px !important;
        font-family: monospace !important;
        font-size: 12px !important;
        outline: none !important;
        -webkit-appearance: none !important;
        -moz-appearance: none !important;
        appearance: none !important;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%234ade80' stroke-width='2.5'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E") !important;
        background-repeat: no-repeat !important;
        background-position: right 10px center !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
        overflow: hidden !important;
        display: block !important;
        scrollbar-width: none !important;
        -ms-overflow-style: none !important;
      }
      #adblock-modal-candidate-select option {
        background-color: #09090b !important;
        color: #4ade80 !important;
      }
      #adblock-modal-info::-webkit-scrollbar, #adblock-selector-modal *::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      #adblock-ui-group {
        position: fixed !important;
        z-index: 2147483647 !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-start !important;
        gap: 8px !important;
        visibility: visible !important;
        opacity: 1 !important;
        pointer-events: none !important;
        transform: none !important;
        filter: none !important;
        clip: auto !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        background: transparent !important;
        box-sizing: border-box !important;
        float: none !important;
        width: auto !important;
        height: auto !important;
        max-width: none !important;
        max-height: none !important;
      }
      #adblock-ui-group * {
        box-sizing: border-box !important;
      }
      .adblock-ui-fab-toggle {
        width: 42px !important;
        height: 42px !important;
        border-radius: 50% !important;
        background: #2563eb !important;
        background-image: none !important;
        color: #ffffff !important;
        border: 1px solid rgba(255, 255, 255, 0.2) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35) !important;
        cursor: pointer !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        font-size: 18px !important;
        transition: transform 0.2s ease, background 0.2s ease !important;
        outline: none !important;
        margin: 0 !important;
        padding: 0 !important;
        float: none !important;
        line-height: 1 !important;
        position: relative !important;
        top: auto !important;
        right: auto !important;
        bottom: auto !important;
        left: auto !important;
        pointer-events: auto !important;
      }
      .adblock-ui-fab-toggle:hover {
        transform: scale(1.08) !important;
        background: #1d4ed8 !important;
      }
      .adblock-ui-menu-wrapper {
        display: flex !important;
        flex-direction: column !important;
        gap: 6px !important;
        opacity: 0 !important;
        visibility: hidden !important;
        transform: translateY(12px) scale(0.92) !important;
        transform-origin: bottom left !important;
        pointer-events: none !important;
        transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.22s !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        background: transparent !important;
        float: none !important;
        position: relative !important;
        width: auto !important;
        height: auto !important;
      }
      #adblock-ui-group.is-open .adblock-ui-menu-wrapper {
        opacity: 1 !important;
        visibility: visible !important;
        transform: translateY(0) scale(1) !important;
        pointer-events: auto !important;
      }
      #adblock-ui-group .adblock-ui-menu-wrapper button,
      #adblock-ui-group .adblock-ui-menu-wrapper .btn {
        margin: 0 !important;
        float: none !important;
        position: relative !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25) !important;
        white-space: nowrap !important;
        text-align: center !important;
        font-family: system-ui, -apple-system, sans-serif !important;
        width: auto !important;
        max-width: none !important;
      }
      @media screen and (max-width: 768px) {
        #adblock-ui-group {
          gap: 6px !important;
        }
        .adblock-ui-fab-toggle {
          width: 36px !important;
          height: 36px !important;
          font-size: 15px !important;
        }
        #adblock-ui-group .adblock-ui-menu-wrapper button,
        #adblock-ui-group .adblock-ui-menu-wrapper .btn {
          padding: 4px 8px !important;
          font-size: 11px !important;
          height: auto !important;
          line-height: 1.2 !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(responsiveStyle);
  }

  const groups = document.createElement('div');
  groups.id = "adblock-ui-group";

  const fabToggle = document.createElement('button');
  fabToggle.className = 'adblock-ui-fab-toggle';
  fabToggle.title = '광고 차단 메뉴';
  fabToggle.innerHTML = '🛡️';

  const menuWrapper = document.createElement('div');
  menuWrapper.className = 'adblock-ui-menu-wrapper';

  fabToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = groups.classList.toggle('is-open');
    fabToggle.innerHTML = isOpen ? '✕' : '🛡️';
  });

  document.addEventListener('click', (e) => {
    if (!groups.contains(e.target)) {
      groups.classList.remove('is-open');
      fabToggle.innerHTML = '🛡️';
    }
  });

  const scriptUpdateBtn = new Button({
    text: "🔄 스크립트 업데이트",
    variant: "warning",
    size: "small",
    onClick: () => {
      const updateUrl = "https://raw.githubusercontent.com/SuperLeeK/tampermonkey-adblocker/main/adblocker.user.js";
      window.open(updateUrl, "_blank");
    },
  });
  if (scriptUpdateBtn && scriptUpdateBtn.element) {
    scriptUpdateBtn.element.style.backgroundColor = '#3b82f6';
    scriptUpdateBtn.element.style.color = '#ffffff';
    scriptUpdateBtn.element.style.fontWeight = '600';
    scriptUpdateBtn.element.style.borderColor = '#60a5fa';
  }

  const gistConfigBtn = new Button({
    text: "⚙️ Gist 설정",
    variant: "warning",
    size: "small",
    onClick: handleGistConfigClick || (() => showGistConfigModal()),
  });

  const pickerCoverBtn = new Button({
    text: "선택자(색상덮기)",
    variant: "success",
    size: "small",
    onClick: handlePickerCoverClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });

  const pickerHideBtn = new Button({
    text: "선택자(영역제거)",
    variant: "success",
    size: "small",
    onClick: handlePickerHideClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });

  const urlBlockBtn = new Button({
    text: "광고링크추가",
    variant: "warning",
    size: "small",
    onClick: handleUrlBlockClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });

  const styleInjectBtn = new Button({
    text: "스타일주입",
    variant: "danger",
    size: "small",
    onClick: handleStyleInjectClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });
  if (styleInjectBtn && styleInjectBtn.element) {
    styleInjectBtn.element.style.backgroundColor = '#f38ba8';
    styleInjectBtn.element.style.color = '#11111b';
    styleInjectBtn.element.style.fontWeight = '600';
    styleInjectBtn.element.style.borderColor = '#f38ba8';
  }

  const selectValueBtn = new Button({
    text: "값선택",
    variant: "primary",
    size: "small",
    onClick: handleSelectValueClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });
  if (selectValueBtn && selectValueBtn.element) {
    selectValueBtn.element.style.setProperty("background-color", "#0284c7", "important");
    selectValueBtn.element.style.setProperty("color", "#ffffff", "important");
    selectValueBtn.element.style.setProperty("font-weight", "600", "important");
    selectValueBtn.element.style.setProperty("border-color", "#38bdf8", "important");
  }

  const shortcutBtn = new Button({
    text: "⌨️ 단축키지정",
    variant: "warning",
    size: "small",
    onClick: handleShortcutClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });
  if (shortcutBtn && shortcutBtn.element) {
    shortcutBtn.element.style.setProperty("background-color", "#a855f7", "important");
    shortcutBtn.element.style.setProperty("background", "linear-gradient(135deg, #a855f7 0%, #7e22ce 100%)", "important");
    shortcutBtn.element.style.setProperty("color", "#ffffff", "important");
    shortcutBtn.element.style.setProperty("font-weight", "600", "important");
    shortcutBtn.element.style.setProperty("border-color", "#a855f7", "important");
  }

  // 요소를 고르지 않고 WJL 함수 이름으로 바로 단축키를 만든다
  const shortcutFnBtn = new Button({
    text: "⚡ 함수 단축키",
    variant: "warning",
    size: "small",
    onClick: handleShortcutFnClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });
  if (shortcutFnBtn && shortcutFnBtn.element) {
    shortcutFnBtn.element.style.setProperty("background-color", "#0ea5e9", "important");
    shortcutFnBtn.element.style.setProperty("background", "linear-gradient(135deg, #0ea5e9 0%, #0369a1 100%)", "important");
    shortcutFnBtn.element.style.setProperty("color", "#ffffff", "important");
    shortcutFnBtn.element.style.setProperty("font-weight", "600", "important");
    shortcutFnBtn.element.style.setProperty("border-color", "#0ea5e9", "important");
  }

  const deleteListBtn = new Button({
    text: "설정제거창",
    variant: "danger",
    size: "small",
    onClick: handleDeleteListClick || (() => Toast.show("블랙리스트에 등록된 사이트에서는 사용할 수 없습니다.")),
  });

  const blacklistBtn = new Button({
    text: isBlacklisted ? "🟢 블랙리스트 해제" : "⛔ 블랙리스트 추가",
    variant: isBlacklisted ? "success" : "danger",
    size: "small",
    onClick: handleBlacklistClick,
  });

  const isBlurActive = isImageBlurEnabled();
  const imageBlurBtn = new Button({
    text: isBlurActive ? "🖼️ 이미지 블러 ON" : "🖼️ 이미지 블러 OFF",
    variant: isBlurActive ? "success" : "warning",
    size: "small",
    onClick: () => {
      window.__adblock_toggleImageBlur();
    },
  });
  if (imageBlurBtn && imageBlurBtn.element) {
    imageBlurBtn.element.id = "adblock-image-blur-btn";
    imageBlurBtn.element.style.backgroundColor = isBlurActive ? '#22c55e' : '#eab308';
    imageBlurBtn.element.style.color = '#09090b';
    imageBlurBtn.element.style.fontWeight = '600';
    imageBlurBtn.element.style.borderColor = isBlurActive ? '#4ade80' : '#fde047';
  }

  const authConfigBtn = new Button({
    text: "🔑 로그인설정",
    variant: "primary",
    size: "small",
    onClick: () => {
      if (typeof showAuthConfigModal === "function") {
        showAuthConfigModal();
      } else {
        if (typeof Toast !== "undefined" && Toast.show) Toast.show("로그인 설정 모달을 열 수 없습니다.");
      }
    },
  });
  if (authConfigBtn && authConfigBtn.element) {
    authConfigBtn.element.style.setProperty("background-color", "#06b6d4", "important");
    authConfigBtn.element.style.setProperty("background", "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)", "important");
    authConfigBtn.element.style.setProperty("color", "#ffffff", "important");
    authConfigBtn.element.style.setProperty("font-weight", "600", "important");
    authConfigBtn.element.style.setProperty("border-color", "#0891b2", "important");
  }

  pickerCoverBtn.appendTo(menuWrapper);
  pickerHideBtn.appendTo(menuWrapper);
  urlBlockBtn.appendTo(menuWrapper);
  styleInjectBtn.appendTo(menuWrapper);
  selectValueBtn.appendTo(menuWrapper);
  shortcutBtn.appendTo(menuWrapper);
  shortcutFnBtn.appendTo(menuWrapper);
  authConfigBtn.appendTo(menuWrapper);
  imageBlurBtn.appendTo(menuWrapper);
  deleteListBtn.appendTo(menuWrapper);
  blacklistBtn.appendTo(menuWrapper);

  groups.appendChild(menuWrapper);
  groups.appendChild(fabToggle);
  fabToggle.style.cursor = 'grab';
  
  if (document.body) {
    document.body.appendChild(groups);
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      if (document.body && !document.getElementById("adblock-ui-group")) {
        document.body.appendChild(groups);
      }
    });
  }

  makeElementDraggable(groups, fabToggle, "adblock_fab_position", { defaultSide: 'left', margin: 10, defaultBottom: 20 });
}

function clipboardEventListener({ handleClick }) {
  // 초기 실행 시 혹은 값이 없을 때 빈 문자열로 설정
  let lastContent = GM_getValue("lastClipboardContent", "");

  async function checkClipboardOnFocus() {
    try {
      // 1. 현재 클립보드 읽기
      const currentClipboard = await navigator.clipboard.readText();
      
      // 2. 저장된 마지막 내용 불러오기 (다른 탭에서 업데이트했을 수 있으므로 다시 읽음)
      lastContent = GM_getValue("lastClipboardContent", "");

      // 3. 내용이 있고, 이전과 다를 때만 실행
      if (currentClipboard && currentClipboard !== lastContent) {
        console.log(
          "%c[감지] 클립보드 내용이 변경되었습니다 (저장소 동기화):",
          "color: #00ff00; font-weight: bold;",
        );
        console.log(currentClipboard);

        // 4. 새로운 내용을 저장소에 즉시 기록 (다른 탭/페이지에서도 인식하도록)
        GM_setValue("lastClipboardContent", currentClipboard);
        
        // 5. 콜백 실행 (prompt 띄우기 등)
        handleClick();
      }
    } catch (err) {
      // 권한 거부(최초 1회 허용 필요)나 포커스 문제 발생 시 무시
    }
  }

  // 브라우저 창/탭으로 포커스가 돌아올 때 체크
  // window.addEventListener("focus", () => {
  //   setTimeout(checkClipboardOnFocus, 150); // 포커스 전환 안정화를 위해 약간의 지연시간 추가
  // });
}

// --- 전역 헬퍼 및 극초기 주입 로직 ---

// 0. URL / Location 객체 uri.match(...) 예외 방지 Polyfill 및 alert 방어
// 0. 메인 월드(unsafeWindow & Page Context)에 URL/Location uri.match Polyfill 및 alert/error 방어 스크립트 주입
(function initPolyfills() {
  const polyfillCode = `(function() {
    try {
      if (typeof URL !== "undefined" && !URL.prototype.match) {
        URL.prototype.match = function (regExp) {
          return (this.href || this.toString()).match(regExp);
        };
      }
      if (typeof Location !== "undefined" && !Location.prototype.match) {
        Location.prototype.match = function (regExp) {
          return (this.href || this.toString()).match(regExp);
        };
      }
      if (typeof window !== "undefined" && window.alert) {
        const origAlert = window.alert;
        window.alert = function (msg) {
          const strMsg = String(msg || "");
          if (strMsg.includes("uri.match") || strMsg.includes("indexOf is not a function") || strMsg.includes("setting 'textarea'") || strMsg.includes("setting textarea")) {
            console.warn("[Dynamic Ad Blocker] Suppressed site error alert:", msg);
            return;
          }
          return origAlert.apply(this, arguments);
        };
      }
      window.addEventListener('error', function(e) {
        const errStr = String(e && (e.message || e.error) || "");
        if (errStr.includes("uri.match") || errStr.includes("indexOf is not a function") || errStr.includes("setting 'textarea'") || errStr.includes("setting textarea")) {
          console.warn("[Dynamic Ad Blocker] Suppressed uncaught site error:", e);
          e.preventDefault && e.preventDefault();
          e.stopPropagation && e.stopPropagation();
          return true;
        }
      }, true);


      // 2. console.clear() 및 감지 트랩 무력화
      try {
        if (typeof console !== 'undefined' && console.clear) {
          console.clear = function() {
            console.warn("[Dynamic Ad Blocker] Suppressed console.clear() devtools detection sweep.");
          };
        }
      } catch (e) {}

    } catch (err) {}
  })();`;

  // 1. unsafeWindow 직접 조작 (Tampermonkey)
  try {
    const targetWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (targetWin.URL && !targetWin.URL.prototype.match) {
      targetWin.URL.prototype.match = function (regExp) {
        return (this.href || this.toString()).match(regExp);
      };
    }
    if (targetWin.Location && !targetWin.Location.prototype.match) {
      targetWin.Location.prototype.match = function (regExp) {
        return (this.href || this.toString()).match(regExp);
      };
    }
    if (targetWin.alert) {
      const origAlert = targetWin.alert;
      targetWin.alert = function (msg) {
        const strMsg = String(msg || "");
        if (strMsg.includes("uri.match") || strMsg.includes("indexOf is not a function") || strMsg.includes("setting 'textarea'") || strMsg.includes("setting textarea")) {
          console.warn("[Dynamic Ad Blocker] Suppressed site alert via unsafeWindow:", msg);
          return;
        }
        return origAlert.apply(this, arguments);
      };
    }
  } catch (e) {}

  // 2. Main World(페이지 컨텍스트) DOM <script> 주입
  const inject = () => {
    try {
      const script = document.createElement("script");
      script.textContent = polyfillCode;
      (document.head || document.documentElement).appendChild(script);
      script.remove();
    } catch (e) {}
  };

  if (document.documentElement || document.head) {
    inject();
  } else {
    document.addEventListener("DOMContentLoaded", inject, { once: true });
  }
})();

function getWildcardDomain(domainOrUrl) {
  if (!domainOrUrl) return domainOrUrl;
  try {
    if (domainOrUrl.startsWith("http://") || domainOrUrl.startsWith("https://")) {
      const url = new URL(domainOrUrl);
      const cleanHost = url.hostname.replace(/^www\./, "");
      const wildcardHost = cleanHost.replace(/\d+/g, "*");
      return `${url.protocol}//${wildcardHost}${url.port ? ':' + url.port : ''}`;
    }
  } catch (e) {}
  const clean = domainOrUrl.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const parts = clean.split(':');
  const hostPart = parts[0].replace(/\d+/g, "*");
  return parts.length > 1 ? `${hostPart}:${parts[1]}` : hostPart;
}

function hasNumericDomain(domainOrUrl) {
  if (!domainOrUrl) return false;
  try {
    if (domainOrUrl.startsWith("http://") || domainOrUrl.startsWith("https://")) {
      const url = new URL(domainOrUrl);
      return /\d+/.test(url.hostname);
    }
  } catch (e) {}
  const clean = domainOrUrl.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const hostOnly = clean.split(':')[0];
  return /\d+/.test(hostOnly);
}

function getUniqueSelector(el) {
  if (!el || el.nodeType !== 1) return '';
  
  if (el.id && typeof el.id === 'string' && el.id.trim() !== '') {
    const cleanId = el.id.trim();
    // 동적 난수 ID 패턴 감지 (예: bd_486616_10226213971, ad_box_98123)
    const matchDynamic = cleanId.match(/^([a-zA-Z_]+)[0-9_\-]+$/);
    if (matchDynamic && matchDynamic[1] && matchDynamic[1].length >= 2) {
      return `[id^="${matchDynamic[1]}"]`;
    }
    const idSel = '#' + CSS.escape(cleanId);
    try {
      if (document.querySelectorAll(idSel).length === 1) {
        return idSel;
      }
    } catch (e) {}
    return idSel;
  }
  
  const tagName = el.tagName.toLowerCase();
  if (el.className && typeof el.className === 'string') {
    const classList = Array.from(el.classList).filter(c => c && c !== 'adblock-picker-overlay');
    if (classList.length > 0) {
      const classSel = tagName + '.' + classList.map(c => CSS.escape(c.trim())).join('.');
      try {
        if (document.querySelectorAll(classSel).length === 1) {
          return classSel;
        }
      } catch (e) {}
    }
  }

  let selector = tagName;
  if (el.className && typeof el.className === 'string') {
    const classes = Array.from(el.classList)
      .filter(c => c && typeof c === 'string' && c !== 'adblock-picker-overlay')
      .map(c => CSS.escape(c.trim()))
      .join('.');
    if (classes) {
      selector += '.' + classes;
    }
  }
  
  const parent = el.parentElement;
  if (parent && parent.tagName && parent.tagName.toLowerCase() !== 'html' && parent.tagName.toLowerCase() !== 'body') {
    const siblings = Array.from(parent.children);
    const index = siblings.indexOf(el) + 1;
    selector += `:nth-child(${index})`;
    
    const parentSelector = getUniqueSelector(parent);
    if (parentSelector) {
      return parentSelector + ' > ' + selector;
    }
  }
  
  return selector;
}

function scoreSelectorCandidate(sel, targetEl) {
  if (!sel) return -1000;
  let score = 500;

  // 1. 단독 ID (#id) 선택자 우대 (+500)
  if (/^[a-z0-9_-]*#[a-zA-Z0-9_-]+$/i.test(sel)) {
    score += 500;
  }

  // 2. 단독 클래스 (.class 또는 tag.class) 선택자 우대 (+300)
  if (/^[a-z0-9_-]*\.[a-zA-Z0-9_-]+$/i.test(sel)) {
    score += 300;
  }

  // 3. 속성 선택자 우대 (+250)
  if (/\[[a-zA-Z0-9_-]+(=|\*=|\^=|\$=)/.test(sel)) {
    score += 250;
  }

  // 4. nth-child 포함 시 감점 (-150 per match)
  const nthMatches = sel.match(/:nth-child/g);
  if (nthMatches) {
    score -= nthMatches.length * 150;
  }

  // 5. 직속 자식/하위 조상 경로 깊이 감점 (-40 per depth)
  const depthMatches = sel.match(/[>\s]/g);
  if (depthMatches) {
    score -= depthMatches.length * 40;
  }

  // 6. 길이에 따른 미세 감점 (짧을수록 선호)
  score -= sel.length;

  // 7. 실시간 유일성 평가 (페이지에서 targetEl을 포함하거나 오직 targetEl 1개만 지칭하는 경우 우대)
  if (targetEl && typeof document !== 'undefined') {
    try {
      const found = querySelectorAllExtended(sel);
      if (found.length === 1 && found[0] === targetEl) {
        score += 400; // 오직 1개 요소만 가리키는 완전 유일 독립 선택자
      } else if (found.includes(targetEl)) {
        score += 150;
      }
    } catch (e) {}
  }

  return score;
}

function generateCandidateSelectors(el) {
  if (!el || el.nodeType !== 1) return [];

  const candidates = [];
  const tagName = el.tagName.toLowerCase();

  // 1. ID 기반 후보
  if (el.id && typeof el.id === 'string' && el.id.trim()) {
    const cleanId = el.id.trim();
    candidates.push('#' + CSS.escape(cleanId));
    candidates.push(`${tagName}#${CSS.escape(cleanId)}`);
  }

  // 2. 클래스 기반 후보
  if (el.className && typeof el.className === 'string') {
    const classList = Array.from(el.classList).filter(c => c && c !== 'adblock-picker-overlay');
    if (classList.length > 0) {
      const fullClass = classList.map(c => CSS.escape(c.trim())).join('.');
      candidates.push('.' + fullClass);
      candidates.push(`${tagName}.${fullClass}`);

      classList.forEach(c => {
        const clean = c.trim();
        if (clean.length >= 2) {
          candidates.push('.' + CSS.escape(clean));
          candidates.push(`${tagName}.${CSS.escape(clean)}`);

          const classPrefixMatch = clean.match(/^([a-zA-Z0-9_-]+?)\d+$/);
          if (classPrefixMatch && classPrefixMatch[1] && classPrefixMatch[1].length >= 3) {
            candidates.push(`[class*="${classPrefixMatch[1]}"]`);
          }
        }
      });
    }
  }

  // 3. 속성 / 데이터(Data) / 커스텀 속성 후보
  if (el.attributes) {
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();

      if (name === "style" || name === "class" || name.startsWith("on")) continue;

      if (name.startsWith("data-") || name.startsWith("aria-") || ["role", "name", "type", "id", "src", "href", "x-show"].includes(name) || name.includes("-")) {
        if (val) {
          if (val.length < 50) {
            candidates.push(`[${name}="${CSS.escape(val)}"]`);
            candidates.push(`${tagName}[${name}="${CSS.escape(val)}"]`);

            const valMatch = val.match(/^([a-zA-Z0-9_-]+?)[\[\d_-]+/);
            if (valMatch && valMatch[1] && valMatch[1].length >= 3) {
              candidates.push(`[${name}*="${valMatch[1]}"]`);
            }
          } else {
            candidates.push(`[${name}]`);
          }
        } else {
          candidates.push(`[${name}]`);
        }
      }
    }
  }

  // 4. 부모 조합 간결 경로 후보
  const parent = el.parentElement;
  if (parent && parent.tagName && !['html', 'body'].includes(parent.tagName.toLowerCase())) {
    const parentTag = parent.tagName.toLowerCase();
    const siblings = Array.from(parent.children);
    const index = siblings.indexOf(el) + 1;

    let parentSel = '';
    if (parent.id) {
      parentSel = '#' + CSS.escape(parent.id.trim());
    } else if (parent.classList && parent.classList.length > 0) {
      const pClass = Array.from(parent.classList).filter(c => c && c !== 'adblock-picker-overlay')[0];
      if (pClass) parentSel = `${parentTag}.${CSS.escape(pClass)}`;
    } else {
      parentSel = parentTag;
    }

    if (parentSel) {
      if (el.classList && el.classList.length > 0) {
        const firstClass = Array.from(el.classList).filter(c => c && c !== 'adblock-picker-overlay')[0];
        if (firstClass) candidates.push(`${parentSel} > ${tagName}.${CSS.escape(firstClass)}`);
      }
      candidates.push(`${parentSel} > ${tagName}:nth-child(${index})`);
    }
  }

  // 5. 기본 계층 풀 경로 선택자
  const primary = getUniqueSelector(el);
  if (primary) candidates.push(primary);

  // 6. 단순 태그명
  candidates.push(tagName);

  const uniqueList = Array.from(new Set(candidates)).filter(s => s && s.trim().length > 0);

  // 가중치 점수에 따라 내림차순 정렬하여 가장 간결하고 유일하며 독립적인 선택자가 1순위(index 0)가 되도록 함
  uniqueList.sort((a, b) => scoreSelectorCandidate(b, el) - scoreSelectorCandidate(a, el));

  return uniqueList;
}

function extractAllResourceUrls(el) {
  const urls = [];
  const currentHost = window.location.hostname;

  function addUrl(str) {
    if (!str || typeof str !== 'string') return;
    if (!str.startsWith('http')) return;
    try {
      const url = new URL(str);
      if (url.protocol === 'data:') return;
      
      const host = url.hostname.toLowerCase();
      const cleanCurrentHost = currentHost.toLowerCase();
      if (host === cleanCurrentHost || host.endsWith('.' + cleanCurrentHost) || cleanCurrentHost.endsWith('.' + host)) {
        return;
      }
      
      urls.push(url.href);
    } catch (e) {}
  }

  function traverse(node) {
    if (!node) return;

    if (node.src) addUrl(node.src);
    if (node.href) addUrl(node.href);
    
    if (node.attributes) {
      for (let i = 0; i < node.attributes.length; i++) {
        const attr = node.attributes[i];
        if (attr.value && attr.value.includes('http')) {
          addUrl(attr.value);
          const matches = attr.value.match(/https?:\/\/[^\s"'()]+/g);
          if (matches) {
            matches.forEach(m => addUrl(decodeURIComponent(m)));
          }
        }
      }
    }
    
    if (node.style && node.style.backgroundImage) {
      const match = node.style.backgroundImage.match(/url\((['"]?)(.*?)\1\)/);
      if (match && match[2]) addUrl(match[2]);
    }
    
    if (node.nodeType === 1) {
      const computedBg = window.getComputedStyle(node).backgroundImage;
      if (computedBg && computedBg !== 'none') {
        const match = computedBg.match(/url\((['"]?)(.*?)\1\)/);
        if (match && match[2]) addUrl(match[2]);
      }
    }

    if (node.tagName && node.tagName.toLowerCase() === 'iframe') {
      try {
        const doc = node.contentDocument || node.contentWindow.document;
        if (doc) {
          traverse(doc.body || doc.documentElement);
        }
      } catch (e) {}
    }

    if (node.children && node.children.length > 0) {
      for (let i = 0; i < node.children.length; i++) {
        traverse(node.children[i]);
      }
    }
  }

  if (!el) return [];

  let ancestor = el;
  while (ancestor && ancestor.tagName && ancestor.tagName.toLowerCase() !== 'body') {
    if (ancestor.src) addUrl(ancestor.src);
    if (ancestor.href) addUrl(ancestor.href);
    ancestor = ancestor.parentElement;
  }

  traverse(el);

  return Array.from(new Set(urls));
}

function buildUrlPattern(urlStr) {
  if (!urlStr) return '';
  try {
    const url = new URL(urlStr);
    const host = url.hostname;
    if (url.protocol === 'data:') return '';
    return `*://${host}/*`;
  } catch (e) {
    return urlStr;
  }
}

let isPickerActive = false;
let currentHoveredElement = null;
let pickerOverlayElement = null;

function startElementPicker(onSelect, options = {}) {
  if (isPickerActive) return;
  isPickerActive = true;

  const isPurple = options && options.theme === 'purple';
  const borderStyle = isPurple ? "3px dashed #cba6f7" : "3px dashed orange";
  const bgStyle = isPurple ? "rgba(203, 166, 247, 0.25)" : "rgba(255, 152, 0, 0.2)";

  Toast.show(options.toast || (isPurple ? '단축키를 할당할 영역을 클릭하세요. (취소: ESC)' : '가릴 광고 영역을 클릭하세요. (취소: ESC)'));

  // 1. iframe 마우스 이벤트 무력화 스타일 주입
  const iframeDisableStyle = document.createElement("style");
  iframeDisableStyle.id = "adblock-iframe-disable-style";
  iframeDisableStyle.innerHTML = "iframe { pointer-events: none !important; }";
  (document.head || document.documentElement).appendChild(iframeDisableStyle);

  // 2. 오버레이 엘리먼트 생성
  pickerOverlayElement = document.createElement("div");
  pickerOverlayElement.id = "adblock-picker-overlay";
  pickerOverlayElement.style.position = "absolute";
  pickerOverlayElement.style.pointerEvents = "none"; // 마우스 이벤트 통과
  pickerOverlayElement.style.zIndex = "1000000"; // 매우 높은 z-index
  pickerOverlayElement.style.border = borderStyle;
  pickerOverlayElement.style.backgroundColor = bgStyle;
  pickerOverlayElement.style.display = "none";
  pickerOverlayElement.style.boxSizing = "border-box";
  document.body.appendChild(pickerOverlayElement);

  const onMouseMove = (e) => {
    if (!isPickerActive) return;
    
    // UI 그룹과 그 하위 요소는 무시
    if (isAdblockUiNode(e.target)) {
      if (pickerOverlayElement) {
        pickerOverlayElement.style.display = "none";
      }
      currentHoveredElement = null;
      return;
    }

    if (currentHoveredElement === e.target) return;

    currentHoveredElement = e.target;
    
    // 바운딩 박스를 계산하여 오버레이 위치 조절
    const rect = currentHoveredElement.getBoundingClientRect();
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
    
    pickerOverlayElement.style.width = rect.width + "px";
    pickerOverlayElement.style.height = rect.height + "px";
    pickerOverlayElement.style.top = (rect.top + scrollTop) + "px";
    pickerOverlayElement.style.left = (rect.left + scrollLeft) + "px";
    pickerOverlayElement.style.display = "block";
  };

  const onClick = (e) => {
    if (!isPickerActive) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (isAdblockUiNode(e.target)) {
      stopPicker();
      return;
    }

    const selectedElement = currentHoveredElement || e.target;
    stopPicker();

    if (selectedElement) {
      const selector = getUniqueSelector(selectedElement);
      if (selector) {
        onSelect(selector, selectedElement);
      }
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      stopPicker();
      Toast.show('선택 모드가 취소되었습니다.');
    }
  };

  const preventAll = (e) => {
    if (!isPickerActive) return;
    
    // 마우스 우클릭(e.button === 2) 또는 contextmenu 이벤트 발생 시 피커 즉시 취소
    if (e.button === 2 || e.type === 'contextmenu') {
      stopPicker();
      Toast.show('선택 모드가 취소되었습니다.');
    }

    if (isAdblockUiNode(e.target)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  const stopPicker = () => {
    isPickerActive = false;
    
    // iframe 무력화 스타일 제거
    const iframeStyle = document.getElementById("adblock-iframe-disable-style");
    if (iframeStyle) {
      iframeStyle.remove();
    }

    if (pickerOverlayElement) {
      pickerOverlayElement.remove();
      pickerOverlayElement = null;
    }
    currentHoveredElement = null;
    
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("contextmenu", preventAll, true); // contextmenu 해제 추가
    
    document.removeEventListener("mousedown", preventAll, true);
    document.removeEventListener("mouseup", preventAll, true);
    document.removeEventListener("pointerdown", preventAll, true);
    document.removeEventListener("pointerup", preventAll, true);
  };

  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("contextmenu", preventAll, true); // contextmenu 등록 추가
  
  document.addEventListener("mousedown", preventAll, true);
  document.addEventListener("mouseup", preventAll, true);
  document.addEventListener("pointerdown", preventAll, true);
  document.addEventListener("pointerup", preventAll, true);
}

let adblockStyleElement = null;
let adblockObserver = null;

function normalizeWildcardSelector(selector) {
  if (!selector || typeof selector !== 'string') return selector;
  // #prefix_* 또는 #prefix* 형태를 [id^="prefix"] 형태로 자동 변환
  return selector.replace(/#([a-zA-Z0-9_\-]+)\*/g, (match, prefix) => {
    return `[id^="${prefix}"]`;
  });
}

function isExtendedSelector(selector) {
  if (!selector || typeof selector !== 'string') return false;
  return selector.includes(':has-text(') || selector.includes(':contains(');
}

function querySelectorAllExtended(selectorStr) {
  if (!selectorStr || typeof selectorStr !== 'string') return [];

  const hasTextIdx = selectorStr.indexOf(':has-text(');
  const containsIdx = selectorStr.indexOf(':contains(');

  if (hasTextIdx === -1 && containsIdx === -1) {
    try {
      return Array.from(document.querySelectorAll(selectorStr));
    } catch (e) {
      return [];
    }
  }

  const keyword = (hasTextIdx !== -1) ? ':has-text(' : ':contains(';
  const targetIdx = (hasTextIdx !== -1) ? hasTextIdx : containsIdx;

  const prefix = selectorStr.substring(0, targetIdx).trim();
  const rest = selectorStr.substring(targetIdx + keyword.length);

  const closeParenIdx = rest.indexOf(')');
  if (closeParenIdx === -1) {
    try {
      return Array.from(document.querySelectorAll(selectorStr));
    } catch (e) {
      return [];
    }
  }

  let textPattern = rest.substring(0, closeParenIdx).trim();
  const suffix = rest.substring(closeParenIdx + 1).trim();

  let baseSelector = prefix || '*';
  let childSelector = '';

  if (suffix) {
    if (prefix.includes(':has(') && suffix.startsWith(')')) {
      let count = 0;
      let closeIdx = -1;
      for (let i = 0; i < suffix.length; i++) {
        if (suffix[i] === ')') {
          count++;
          closeIdx = i;
          break;
        }
      }
      if (closeIdx !== -1) {
        baseSelector = prefix + suffix.substring(0, closeIdx + 1);
        childSelector = suffix.substring(closeIdx + 1).trim();
      } else {
        baseSelector = prefix + suffix;
      }
    } else if (suffix.startsWith('>') || suffix.startsWith(' ') || suffix.startsWith('+') || suffix.startsWith('~')) {
      childSelector = suffix;
    } else {
      baseSelector = prefix + suffix;
    }
  }

  // 감싸는 따옴표 제거 ('BL' 또는 "BL" -> BL)
  if ((textPattern.startsWith("'") && textPattern.endsWith("'")) ||
      (textPattern.startsWith('"') && textPattern.endsWith('"'))) {
    textPattern = textPattern.slice(1, -1);
  }

  let candidates = [];
  try {
    candidates = Array.from(document.querySelectorAll(baseSelector));
  } catch (e) {
    return [];
  }

  const filtered = candidates.filter(el => {
    if (!el) return false;
    const text = el.textContent || '';

    // 정규식 패턴인 경우 (예: /BL/i)
    if (textPattern.startsWith('/') && textPattern.lastIndexOf('/') > 0) {
      const lastSlashIdx = textPattern.lastIndexOf('/');
      const patternStr = textPattern.slice(1, lastSlashIdx);
      const flags = textPattern.slice(lastSlashIdx + 1);
      try {
        const regex = new RegExp(patternStr, flags);
        return regex.test(text);
      } catch (e) {
        return false;
      }
    }

    return text.includes(textPattern);
  });

  if (childSelector) {
    const results = [];
    filtered.forEach(parentEl => {
      try {
        const subChildren = parentEl.querySelectorAll(`:scope ${childSelector}`);
        results.push(...Array.from(subChildren));
      } catch (e) {}
    });
    return Array.from(new Set(results));
  }

  return filtered;
}

function extractStringSelectors(list) {
  if (!Array.isArray(list)) return [];
  return list.map(item => {
    if (!item) return '';
    let str = '';
    if (typeof item === 'string') {
      str = item;
    } else if (typeof item === 'object') {
      str = item.selector || item.pattern || item.value || item.text || '';
    }
    return normalizeWildcardSelector(str.trim());
  }).filter(Boolean);
}

function deduplicateRuleList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];

  list.forEach(item => {
    if (!item) return;
    const textKey = typeof item === 'string' ? item.trim() : ((item.selector || item.pattern || item.value || item.text || '').trim());
    if (textKey && !seen.has(textKey)) {
      seen.add(textKey);
      result.push(item);
    }
  });
  return result;
}

function parseRuleItem(item) {
  if (!item) return { text: "", createdAt: null };
  if (typeof item === "string") {
    return { text: item, createdAt: null };
  }
  let textVal = "";
  if (item.optionLabel && item.selector) {
    textVal = `${item.selector} → ${item.optionLabel}`;
  } else {
    textVal = item.selector || item.pattern || item.value || "";
  }
  if (!textVal && item.key && item.target) {
    textVal = `'${item.key}' 키 -> ${item.target}`;
  }
  if (!textVal && (item.when || item.do)) {
    textVal = describeActionRule(item);
  }
  return {
    text: textVal,
    createdAt: item.createdAt || null,
  };
}

function formatShortDate(timestampOrIso) {
  if (!timestampOrIso) return "";
  const d = new Date(timestampOrIso);
  if (isNaN(d.getTime())) return "";
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  return `${month}.${day} ${hours}:${minutes}`;
}

const TOGGLE_GROUPS_STORAGE_KEY = "adblock_toggle_groups";
const HIDE_INLINE_PROPS = ["display", "visibility", "height", "min-height", "margin", "padding"];
const COVER_INLINE_PROPS = ["position", "overflow", "background-color", "color"];

let lastAppliedBundles = null;

function isAdblockUiNode(el) {
  if (!el || !el.closest) return false;
  return !!el.closest("#adblock-ui-group, #adblock-toggle-dock, #adblock-bookmark-ui-group, #adblock-selector-modal, #adblock-auth-modal, .adblock-modal-overlay, #adblock-toggle-assign, #adblock-select-value-modal");
}

function getToggleHostKey() {
  return normalizeDomain(window.location.host || window.location.hostname || "");
}

function loadAllToggleGroups() {
  const raw = GM_getValue(TOGGLE_GROUPS_STORAGE_KEY, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function getHostToggleGroups() {
  const list = loadAllToggleGroups()[getToggleHostKey()];
  return Array.isArray(list) ? list : [];
}

function setHostToggleGroups(groups) {
  const all = loadAllToggleGroups();
  const key = getToggleHostKey();
  if (!groups || groups.length === 0) delete all[key];
  else all[key] = groups;
  toggleLocalRevision += 1;
  GM_setValue(TOGGLE_GROUPS_STORAGE_KEY, all);
  return syncToggleGroupsToGist(all);
}

function toggleStoreHasGroups(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return Object.keys(data).some((key) => Array.isArray(data[key]) && data[key].length > 0);
}

let toggleGistQueue = Promise.resolve();
let toggleLocalRevision = 0;

function syncToggleGroupsToGist(data) {
  const snapshot = JSON.parse(JSON.stringify(data || {}));
  toggleGistQueue = toggleGistQueue
    .catch(() => {})
    .then(() => writeToggleGroupsToGist(snapshot));
  return toggleGistQueue;
}

async function writeToggleGroupsToGist(data) {
  const gistConfig = getGistConfig();
  if (!gistConfig || !gistConfig.gistId || !gistConfig.token || typeof useGist !== "function") {
    return false;
  }
  try {
    const { set } = useGist(
      gistConfig.gistId,
      gistConfig.token,
      gistConfig.toggleFileName || "ad_selector_toggles.json"
    );
    await set(data);
    return true;
  } catch (err) {
    console.error("[Toggle] Gist 동기화 실패:", err);
    if (typeof Toast !== "undefined" && Toast.show) {
      Toast.show("토글 스위치를 Gist에 저장하지 못했습니다.");
    }
    return false;
  }
}

async function fetchToggleGroupsFromGist() {
  const local = loadAllToggleGroups();
  const gistConfig = getGistConfig();
  if (!gistConfig || !gistConfig.gistId || !gistConfig.token || typeof useGist !== "function") {
    return local;
  }
  const revisionAtStart = toggleLocalRevision;
  try {
    const { get } = useGist(
      gistConfig.gistId,
      gistConfig.token,
      gistConfig.toggleFileName || "ad_selector_toggles.json"
    );
    const remote = await get();
    if (toggleLocalRevision !== revisionAtStart) return loadAllToggleGroups();
    if (remote && typeof remote === "object" && !Array.isArray(remote)) {
      GM_setValue(TOGGLE_GROUPS_STORAGE_KEY, remote);
      return remote;
    }
  } catch (err) {
    const message = String((err && err.message) || err || "");
    console.warn("[Toggle] Gist 불러오기 실패, 로컬 캐시 사용:", err);
    if (toggleLocalRevision === revisionAtStart && message.includes("파일을 찾을 수 없습니다") && toggleStoreHasGroups(local)) {
      syncToggleGroupsToGist(local);
    }
  }
  return loadAllToggleGroups();
}

function replaceStringsInRuleItem(item, from, to) {
  if (!from) return { item, changed: false };
  if (typeof item === "string") {
    if (!item.includes(from)) return { item, changed: false };
    return { item: item.split(from).join(to), changed: true };
  }
  if (Array.isArray(item)) {
    let changed = false;
    item.forEach((child, index) => {
      const result = replaceStringsInRuleItem(child, from, to);
      if (!result.changed) return;
      item[index] = result.item;
      changed = true;
    });
    return { item, changed };
  }
  if (!item || typeof item !== "object") return { item, changed: false };
  let changed = false;
  Object.keys(item).forEach((key) => {
    if (key === "createdAt" || key === "color" || key === "isFunc" || key === "action" || key === "id" || key === "once" || key === "type") return;
    const value = item[key];
    if (typeof value === "string" && value.includes(from)) {
      item[key] = value.split(from).join(to);
      changed = true;
    } else if (value && typeof value === "object") {
      const result = replaceStringsInRuleItem(value, from, to);
      if (result.changed) changed = true;
    }
  });
  return { item, changed };
}

function renameToggleRuleSelectors(pairs) {
  if (!pairs || pairs.length === 0) return Promise.resolve();
  const groups = getHostToggleGroups();
  let changed = false;
  groups.forEach((group) => {
    (group.rules || []).forEach((rule) => {
      pairs.forEach((pair) => {
        if (rule.type === pair.type && rule.selector === pair.before) {
          rule.selector = pair.after;
          changed = true;
        }
      });
    });
  });
  if (!changed) return Promise.resolve();
  return setHostToggleGroups(groups) || Promise.resolve();
}

function ruleSelectorKey(item) {
  if (!item) return "";
  const raw = typeof item === "string"
    ? item
    : (item.selector || item.pattern || item.value || item.text || "");
  return normalizeWildcardSelector(String(raw).trim());
}

function ruleIdentity(rule) {
  return `${rule.type}\n${rule.selector}`;
}

function makeToggleId(index) {
  return `tg_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`;
}

function toggleTypeLabel(type) {
  if (type === "hide") return "제거";
  if (type === "custom") return "스타일";
  if (type === "cover") return "덮기";
  return "규칙";
}

function shortToggleLabel(selector) {
  const text = String(selector || "");
  return text.length > 22 ? `${text.slice(0, 21)}…` : text;
}

function escapeToggleHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

function getDisabledSelectorsByType() {
  const disabled = { cover: new Set(), hide: new Set(), custom: new Set() };
  getHostToggleGroups().forEach((group) => {
    if (!group || group.enabled !== false) return;
    (group.rules || []).forEach((rule) => {
      if (disabled[rule.type] && rule.selector) disabled[rule.type].add(rule.selector);
    });
  });
  return disabled;
}

function filterRulesByDisabled(list, disabledSet) {
  if (!Array.isArray(list) || !disabledSet || disabledSet.size === 0) return list || [];
  return list.filter((item) => {
    const key = ruleSelectorKey(item);
    return !key || !disabledSet.has(key);
  });
}

function detachRulesFromToggleGroups(groups, rules, exceptGroupId) {
  const ban = new Set((rules || []).map(ruleIdentity));
  const next = [];
  (groups || []).forEach((group) => {
    const kept = (group.rules || []).filter((rule) => {
      if (group.id === exceptGroupId) return true;
      return !ban.has(ruleIdentity(rule));
    });
    if (kept.length === 0) return;
    next.push({ ...group, rules: kept });
  });
  return next;
}

const styledByUs = new WeakMap();

function stylePropsFromText(styleText) {
  const props = [];
  String(styleText || "").split(";").forEach((chunk) => {
    const idx = chunk.indexOf(":");
    if (idx === -1) return;
    const prop = chunk.slice(0, idx).trim();
    if (prop) props.push(prop);
  });
  return props;
}

function markStyled(el, kind, props) {
  if (!el) return;
  let state = styledByUs.get(el);
  if (!state) {
    state = { hide: false, cover: false, custom: new Set() };
    styledByUs.set(el, state);
  }
  if (kind === "hide") state.hide = true;
  else if (kind === "cover") state.cover = true;
  else if (props) props.forEach((prop) => state.custom.add(prop.toLowerCase()));
}

function clearInlineProps(el, props) {
  if (!el || !el.style) return;
  props.forEach((prop) => {
    try { el.style.removeProperty(prop); } catch (e) {}
  });
}

function revertDisabledInlineStyles(bundles, disabled) {
  if (!disabled) return;

  const release = (type, props, attr) => {
    const set = disabled[type];
    if (!set || set.size === 0) return;

    const clearEl = (el, styleText) => {
      if (!el || isAdblockUiNode(el)) return;
      if (type === "custom") {
        const state = styledByUs.get(el);
        if (!state) return;
        const owned = stylePropsFromText(styleText).filter((prop) => state.custom.has(prop.toLowerCase()));
        clearInlineProps(el, owned);
        owned.forEach((prop) => state.custom.delete(prop.toLowerCase()));
      } else {
        clearInlineProps(el, props);
        const state = styledByUs.get(el);
        if (state) state[type] = false;
      }
      el.removeAttribute(attr);
    };

    const list = bundles
      ? (type === "hide" ? bundles.hide : type === "cover" ? bundles.cover : bundles.style)
      : [];
    if (Array.isArray(list)) {
      list.forEach((item) => {
        const key = ruleSelectorKey(item);
        if (!key || !set.has(key)) return;
        let nodes = [];
        try { nodes = querySelectorAllExtended(key); } catch (e) { nodes = []; }
        const styleText = typeof item === "object" ? item.style : "";
        nodes.forEach((el) => clearEl(el, styleText));
      });
    }

    if (typeof document === "undefined" || !document.querySelectorAll) return;
    document.querySelectorAll("[" + attr + "]").forEach((el) => {
      if (set.has(el.getAttribute(attr))) clearEl(el, "");
    });
  };

  release("hide", HIDE_INLINE_PROPS, "data-adblock-hide");
  release("cover", COVER_INLINE_PROPS, "data-adblock-cover");
  release("custom", [], "data-adblock-style");
}

function reapplyAdblockRules() {
  if (lastAppliedBundles) {
    applyAdblockRulesSync(lastAppliedBundles.cover, lastAppliedBundles.hide, lastAppliedBundles.style);
    return;
  }

  const currentHost = window.location.host || window.location.hostname;
  const rulesArray = GM_getValue("cachedRules", []);
  const combinedCover = [];
  const combinedHide = [];
  const combinedStyle = [];
  if (Array.isArray(rulesArray)) {
    rulesArray.forEach((rule) => {
      const ruleHost = (rule.host || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (!isMatch(ruleHost, currentHost)) return;
      if (rule.selectorList) combinedCover.push(...rule.selectorList);
      if (rule.displayNoneSelectorList) combinedHide.push(...rule.displayNoneSelectorList);
      if (rule.customStyleList) combinedStyle.push(...rule.customStyleList);
    });
  }
  applyAdblockRulesSync(combinedCover, combinedHide, combinedStyle);
}

function removeRulesFromToggleGroups(rules) {
  if (!rules || rules.length === 0) return;
  setHostToggleGroups(detachRulesFromToggleGroups(getHostToggleGroups(), rules, null));
  renderToggleDock();
}

function createToggleGroups(entries) {
  const flat = [];
  entries.forEach((entry) => flat.push(...entry.rules));
  const groups = detachRulesFromToggleGroups(getHostToggleGroups(), flat, null);
  entries.forEach((entry, index) => {
    const uniq = [];
    const seen = new Set();
    entry.rules.forEach((rule) => {
      const id = ruleIdentity(rule);
      if (seen.has(id)) return;
      seen.add(id);
      uniq.push({ type: rule.type, selector: rule.selector });
    });
    if (uniq.length === 0) return;
    groups.push({
      id: makeToggleId(index),
      name: entry.name,
      enabled: true,
      rules: uniq
    });
  });
  setHostToggleGroups(groups);
  renderToggleDock();
  reapplyAdblockRules();
}

function addRulesToToggleGroup(groupId, rules) {
  const groups = detachRulesFromToggleGroups(getHostToggleGroups(), rules, groupId);
  const group = groups.find((item) => item.id === groupId);
  if (!group) return null;
  const seen = new Set(group.rules.map(ruleIdentity));
  rules.forEach((rule) => {
    const id = ruleIdentity(rule);
    if (seen.has(id)) return;
    seen.add(id);
    group.rules.push({ type: rule.type, selector: rule.selector });
  });
  setHostToggleGroups(groups);
  renderToggleDock();
  reapplyAdblockRules();
  return group;
}

function setToggleGroupEnabled(groupId, enabled) {
  const groups = getHostToggleGroups();
  const group = groups.find((item) => item.id === groupId);
  if (!group || group.enabled === enabled) return;
  group.enabled = enabled;
  setHostToggleGroups(groups);
  reapplyAdblockRules();
  const dock = document.getElementById("adblock-toggle-dock");
  if (dock) fillToggleDockList(dock);
}

function setAllToggleGroupsEnabled(enabled) {
  const groups = getHostToggleGroups();
  let changed = false;
  groups.forEach((group) => {
    const isOn = group.enabled !== false;
    if (isOn === enabled) return;
    group.enabled = enabled;
    changed = true;
  });
  if (!changed) return;
  setHostToggleGroups(groups);
  reapplyAdblockRules();
  const dock = document.getElementById("adblock-toggle-dock");
  if (dock) fillToggleDockList(dock);
}

function renameToggleGroup(groupId, name) {
  const nextName = String(name || "").trim();
  const groups = getHostToggleGroups();
  const group = groups.find((item) => item.id === groupId);
  if (group && nextName) {
    group.name = nextName;
    setHostToggleGroups(groups);
  }
  const dock = document.getElementById("adblock-toggle-dock");
  if (dock) fillToggleDockList(dock);
}

function removeToggleGroup(groupId) {
  setHostToggleGroups(getHostToggleGroups().filter((group) => group.id !== groupId));
  reapplyAdblockRules();
  renderToggleDock();
}

function moveToggleGroup(groupId, toIndex) {
  const groups = getHostToggleGroups();
  const from = groups.findIndex((group) => group.id === groupId);
  if (from < 0 || toIndex < 0 || toIndex > groups.length - 1 || from === toIndex) return;
  const [item] = groups.splice(from, 1);
  groups.splice(toIndex, 0, item);
  setHostToggleGroups(groups);
  renderToggleDock();
}

function shiftToggleGroup(groupId, delta) {
  const groups = getHostToggleGroups();
  const from = groups.findIndex((group) => group.id === groupId);
  if (from < 0) return;
  moveToggleGroup(groupId, from + delta);
}

function keepToggleDockOnScreen(dock) {
  if (!dock || !dock.isConnected) return;
  const margin = 10;
  const list = dock.querySelector(".adblock-toggle-dock-list");
  if (list) list.style.removeProperty("max-height");

  let rect = dock.getBoundingClientRect();
  const winH = window.innerHeight || document.documentElement.clientHeight || 0;
  if (!winH || !rect.height) return;

  const available = Math.max(120, winH - margin * 2);
  if (rect.height > available && list) {
    const listRect = list.getBoundingClientRect();
    const next = Math.max(72, Math.floor(listRect.height - (rect.height - available)));
    list.style.setProperty("max-height", `${next}px`, "important");
    rect = dock.getBoundingClientRect();
  }

  if (rect.top >= margin - 0.5) return;

  const snap = dock.__adblockSnap;
  const currentBottom = winH - rect.bottom;
  if (snap) {
    snap.setBottomPosition(currentBottom, true);
    return;
  }
  const maxBottom = Math.max(margin, winH - rect.height - margin);
  const clamped = Math.min(maxBottom, Math.max(margin, currentBottom));
  dock.style.setProperty("bottom", `${clamped}px`, "important");
  dock.style.setProperty("top", "auto", "important");
}

function ensureToggleDockStyle() {
  let style = document.getElementById("adblock-toggle-dock-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "adblock-toggle-dock-style";
    (document.head || document.documentElement).appendChild(style);
  }
  if (style.dataset.version === "202611050920") return;
  style.dataset.version = "202611050920";
  style.textContent = `
    #adblock-toggle-dock {
      position: fixed !important;
      z-index: 2147483645 !important;
      display: flex !important;
      flex-direction: column !important;
      width: 280px !important;
      max-width: calc(100vw - 20px) !important;
      background: #18181b !important;
      color: #f4f4f5 !important;
      border: 1px solid rgba(255, 255, 255, 0.14) !important;
      border-radius: 12px !important;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45) !important;
      font-family: system-ui, -apple-system, sans-serif !important;
      font-size: 12px !important;
      overflow: hidden !important;
      pointer-events: auto !important;
    }
    #adblock-toggle-dock * { box-sizing: border-box !important; }
    #adblock-toggle-dock .adblock-toggle-dock-header,
    #adblock-toggle-dock .adblock-toggle-dock-list,
    #adblock-toggle-dock .adblock-toggle-row {
      width: 100% !important;
    }
    #adblock-toggle-dock .adblock-toggle-dock-header {
      display: flex !important;
      align-items: center !important;
      flex-shrink: 0 !important;
      gap: 8px !important;
      padding: 6px 8px 6px 10px !important;
      background: #11111b !important;
      border-bottom: 1px solid #313244 !important;
    }
    #adblock-toggle-dock .adblock-toggle-dock-handle {
      flex: 1 !important;
      min-width: 0 !important;
      padding: 2px 0 !important;
      background: transparent !important;
      color: #89b4fa !important;
      font-weight: 700 !important;
      font-size: 12px !important;
      cursor: grab !important;
      user-select: none !important;
      touch-action: none !important;
    }
    #adblock-toggle-dock .adblock-toggle-dock-list {
      position: relative !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 6px !important;
      max-height: min(50vh, 360px, calc(100vh - 80px)) !important;
      overflow-y: auto !important;
      padding: 8px !important;
    }
    #adblock-toggle-dock .adblock-toggle-row {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      padding: 6px !important;
      border: 1px solid #313244 !important;
      border-radius: 8px !important;
      background: #1e1e2e !important;
    }
    #adblock-toggle-dock .adblock-toggle-row.is-off {
      opacity: 0.72 !important;
    }
    #adblock-toggle-dock .adblock-toggle-name,
    #adblock-toggle-dock .adblock-toggle-remove,
    #adblock-toggle-dock .adblock-toggle-rename-input {
      font-family: system-ui, -apple-system, sans-serif !important;
    }
    #adblock-toggle-dock .adblock-toggle-name {
      flex: 1 !important;
      min-width: 0 !important;
      padding: 0 !important;
      border: none !important;
      background: transparent !important;
      color: #f4f4f5 !important;
      text-align: left !important;
      cursor: text !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    #adblock-toggle-dock .adblock-toggle-rename-input {
      flex: 1 !important;
      min-width: 0 !important;
      width: auto !important;
      padding: 2px 4px !important;
      border: 1px solid #89b4fa !important;
      border-radius: 4px !important;
      background: #09090b !important;
      color: #f4f4f5 !important;
      font-size: 12px !important;
    }
    #adblock-toggle-dock .adblock-toggle-count {
      flex-shrink: 0 !important;
      color: #a6adc8 !important;
      font-size: 11px !important;
      font-variant-numeric: tabular-nums !important;
    }
    #adblock-toggle-dock .adblock-toggle-order {
      display: inline-flex !important;
      width: 22px !important;
      min-width: 22px !important;
      height: 22px !important;
      flex: 0 0 22px !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 1px solid #3f3f46 !important;
      border-radius: 4px !important;
      background: #27272a !important;
      color: #f4f4f5 !important;
      cursor: pointer !important;
      align-items: center !important;
      justify-content: center !important;
      font-size: 12px !important;
      line-height: 1 !important;
      font-family: system-ui, sans-serif !important;
    }
    #adblock-toggle-dock .adblock-toggle-order:disabled {
      opacity: 0.35 !important;
      cursor: default !important;
    }
    #adblock-toggle-dock .adblock-toggle-switch {
      position: relative !important;
      display: inline-block !important;
      width: 36px !important;
      height: 20px !important;
      flex-shrink: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      background: transparent !important;
      cursor: pointer !important;
    }
    #adblock-toggle-dock .adblock-toggle-slider {
      position: absolute !important;
      inset: 0 !important;
      background: #3f3f46 !important;
      border-radius: 999px !important;
      pointer-events: none !important;
    }
    #adblock-toggle-dock .adblock-toggle-slider::before {
      content: "" !important;
      position: absolute !important;
      width: 16px !important;
      height: 16px !important;
      left: 2px !important;
      top: 2px !important;
      background: #ffffff !important;
      border-radius: 50% !important;
      transform: none !important;
    }
    #adblock-toggle-dock .adblock-toggle-switch[aria-checked="true"] .adblock-toggle-slider {
      background: #22c55e !important;
    }
    #adblock-toggle-dock .adblock-toggle-switch[aria-checked="true"] .adblock-toggle-slider::before {
      transform: translateX(16px) !important;
    }
    #adblock-toggle-dock .adblock-toggle-remove {
      width: 22px !important;
      height: 22px !important;
      flex-shrink: 0 !important;
      padding: 0 !important;
      border: none !important;
      border-radius: 6px !important;
      background: transparent !important;
      color: #a6adc8 !important;
      cursor: pointer !important;
      font-size: 16px !important;
      line-height: 1 !important;
    }
    #adblock-toggle-dock .adblock-toggle-remove:hover {
      background: #313244 !important;
      color: #f38ba8 !important;
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function syncMasterToggle(dock) {
  const btn = dock.querySelector("[data-toggle-all]");
  if (!btn) return;
  const groups = getHostToggleGroups();
  const allOn = groups.length > 0 && groups.every((group) => group.enabled !== false);
  btn.setAttribute("aria-checked", allOn ? "true" : "false");
  btn.title = allOn ? "전체 끄기" : "전체 켜기";
}

function ensureToggleDockHeader(dock) {
  if (dock.querySelector(".adblock-toggle-dock-header")) return;
  const header = document.createElement("div");
  header.className = "adblock-toggle-dock-header";
  const handle = dock.querySelector(".adblock-toggle-dock-handle");
  if (handle) {
    handle.parentNode.insertBefore(header, handle);
    header.appendChild(handle);
  } else {
    dock.insertBefore(header, dock.firstChild);
    const title = document.createElement("div");
    title.className = "adblock-toggle-dock-handle";
    title.title = "드래그해서 옮깁니다. 이름은 눌러 수정합니다.";
    title.textContent = "토글 스위치";
    header.appendChild(title);
  }
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "adblock-toggle-switch adblock-toggle-all";
  allBtn.setAttribute("data-toggle-all", "");
  allBtn.innerHTML = '<span class="adblock-toggle-slider"></span>';
  header.appendChild(allBtn);
}

function fillToggleDockList(dock) {
  ensureToggleDockHeader(dock);
  const list = dock.querySelector(".adblock-toggle-dock-list");
  if (!list) return;
  const groups = getHostToggleGroups();
  if (groups.length === 0) {
    dock.remove();
    return;
  }
  syncMasterToggle(dock);
  list.innerHTML = groups.map((group, index) => {
    const off = group.enabled === false;
    const rules = group.rules || [];
    const title = rules.map((rule) => `${toggleTypeLabel(rule.type)} ${rule.selector}`).join("\n");
    const id = escapeToggleHtml(group.id);
    return `
      <div class="adblock-toggle-row${off ? " is-off" : ""}" data-row-id="${id}">
        <button type="button" class="adblock-toggle-name" data-rename-toggle="${id}" title="${escapeToggleHtml(title || group.name)}">${escapeToggleHtml(group.name || "스위치")}</button>
        <span class="adblock-toggle-count">${rules.length}</span>
        <button type="button" class="adblock-toggle-order" data-move-toggle="${id}" data-move-dir="-1" title="위로" ${index === 0 ? "disabled" : ""}>▲</button>
        <button type="button" class="adblock-toggle-order" data-move-toggle="${id}" data-move-dir="1" title="아래로" ${index === groups.length - 1 ? "disabled" : ""}>▼</button>
        <button type="button" class="adblock-toggle-switch" data-toggle-id="${id}" aria-checked="${off ? "false" : "true"}" title="${off ? "꺼짐: 제거/덮기 해제" : "켜짐: 제거/덮기 적용"}">
          <span class="adblock-toggle-slider"></span>
        </button>
        <button type="button" class="adblock-toggle-remove" data-remove-toggle="${id}" title="이 스위치 삭제">&times;</button>
      </div>
    `;
  }).join("");
  list.querySelectorAll(".adblock-toggle-order").forEach((btn) => {
    const orderStyle = {
      display: "inline-flex",
      width: "22px",
      "min-width": "22px",
      height: "22px",
      flex: "0 0 22px",
      margin: "0",
      padding: "0",
      border: "1px solid #3f3f46",
      "border-radius": "4px",
      background: "#27272a",
      color: "#f4f4f5",
      cursor: btn.disabled ? "default" : "pointer",
      opacity: btn.disabled ? "0.35" : "1",
      "align-items": "center",
      "justify-content": "center",
      "font-size": "12px",
      "line-height": "1",
      "font-family": "system-ui, sans-serif"
    };
    Object.entries(orderStyle).forEach(([key, value]) => {
      btn.style.setProperty(key, value, "important");
    });
  });
  keepToggleDockOnScreen(dock);
}

function beginToggleRename(groupId, nameEl) {
  const group = getHostToggleGroups().find((item) => item.id === groupId);
  if (!group || !nameEl) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "adblock-toggle-rename-input";
  input.value = group.name || "";
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (save) renameToggleGroup(groupId, input.value);
    else {
      const dock = document.getElementById("adblock-toggle-dock");
      if (dock) fillToggleDockList(dock);
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

function bindToggleDockEvents(dock) {
  dock.addEventListener("click", (e) => {
    const allBtn = e.target.closest("[data-toggle-all]");
    if (allBtn) {
      e.preventDefault();
      e.stopPropagation();
      setAllToggleGroupsEnabled(allBtn.getAttribute("aria-checked") !== "true");
      return;
    }
    const orderBtn = e.target.closest("[data-move-toggle]");
    if (orderBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (orderBtn.disabled) return;
      const dir = Number(orderBtn.getAttribute("data-move-dir"));
      shiftToggleGroup(orderBtn.getAttribute("data-move-toggle"), dir);
      return;
    }
    const toggleBtn = e.target.closest(".adblock-toggle-switch");
    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      const nextEnabled = toggleBtn.getAttribute("aria-checked") !== "true";
      setToggleGroupEnabled(toggleBtn.getAttribute("data-toggle-id"), nextEnabled);
      return;
    }
    const removeBtn = e.target.closest("[data-remove-toggle]");
    if (removeBtn) {
      e.preventDefault();
      e.stopPropagation();
      removeToggleGroup(removeBtn.getAttribute("data-remove-toggle"));
      return;
    }
    const renameBtn = e.target.closest("[data-rename-toggle]");
    if (renameBtn) {
      e.preventDefault();
      e.stopPropagation();
      beginToggleRename(renameBtn.getAttribute("data-rename-toggle"), renameBtn);
    }
  });
}

function renderToggleDock() {
  if (typeof checkIsBlacklisted === "function" && checkIsBlacklisted()) {
    const blockedDock = document.getElementById("adblock-toggle-dock");
    if (blockedDock) blockedDock.remove();
    return;
  }
  const groups = getHostToggleGroups();
  const existing = document.getElementById("adblock-toggle-dock");
  if (groups.length === 0) {
    if (existing) existing.remove();
    return;
  }
  if (!document.body) {
    document.addEventListener("DOMContentLoaded", () => renderToggleDock(), { once: true });
    return;
  }
  ensureToggleDockStyle();
  if (existing && document.body.contains(existing)) {
    fillToggleDockList(existing);
    return;
  }
  if (existing) existing.remove();

  const dock = document.createElement("div");
  dock.id = "adblock-toggle-dock";
  dock.innerHTML = `
    <div class="adblock-toggle-dock-header">
      <div class="adblock-toggle-dock-handle" title="드래그해서 옮깁니다. 이름은 눌러 수정합니다.">토글 스위치</div>
      <button type="button" class="adblock-toggle-switch adblock-toggle-all" data-toggle-all aria-checked="true" title="전체 끄기">
        <span class="adblock-toggle-slider"></span>
      </button>
    </div>
    <div class="adblock-toggle-dock-list"></div>
  `;
  document.body.appendChild(dock);
  bindToggleDockEvents(dock);
  fillToggleDockList(dock);
  const handle = dock.querySelector(".adblock-toggle-dock-handle");
  makeElementDraggable(dock, handle, "adblock_toggle_dock_position", {
    defaultSide: "left",
    margin: 10,
    defaultBottom: 80,
    fitElement: true,
    skipCollision: true
  });
  keepToggleDockOnScreen(dock);
}

function ensureToggleDock() {
  if (getHostToggleGroups().length === 0) return;
  const dock = document.getElementById("adblock-toggle-dock");
  if (!dock || !document.body || !document.body.contains(dock)) renderToggleDock();
}

function showToggleAssignDialog(rules, options = {}) {
  const existing = document.getElementById("adblock-toggle-assign");
  if (existing) existing.remove();

  const unique = [];
  const seen = new Set();
  (rules || []).forEach((rule) => {
    if (!rule || !rule.selector) return;
    const id = ruleIdentity(rule);
    if (seen.has(id)) return;
    seen.add(id);
    unique.push({ type: rule.type, selector: rule.selector });
  });
  if (unique.length === 0) return;

  if (!document.getElementById("adblock-toggle-assign-style")) {
    const assignStyle = document.createElement("style");
    assignStyle.id = "adblock-toggle-assign-style";
    assignStyle.textContent = `
      #adblock-toggle-assign,
      #adblock-toggle-assign * {
        box-sizing: border-box !important;
      }
      #adblock-toggle-assign .adblock-toggle-assign-card {
        overflow-x: hidden !important;
        overflow-y: auto !important;
      }
      #adblock-toggle-assign input,
      #adblock-toggle-assign button {
        display: block !important;
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        margin-left: 0 !important;
        margin-right: 0 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(assignStyle);
  }

  const overlay = document.createElement("div");
  overlay.id = "adblock-toggle-assign";
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;overflow:hidden;";

  const card = document.createElement("div");
  card.className = "adblock-toggle-assign-card";
  card.style.cssText = "width:100%;max-width:420px;max-height:min(80vh,560px);overflow-x:hidden;overflow-y:auto;background:#18181b;color:#f4f4f5;border:1px solid #3f3f46;border-radius:12px;padding:16px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;box-shadow:0 20px 40px rgba(0,0,0,0.5);box-sizing:border-box;";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:700;font-size:14px;margin-bottom:6px;";
  title.textContent = "토글 스위치에 담기";

  const desc = document.createElement("div");
  desc.style.cssText = "color:#a1a1aa;font-size:12px;line-height:1.45;margin-bottom:12px;";
  desc.textContent = `선택한 ${unique.length}개 규칙을 스위치로 만듭니다. 스위치는 여러 개 둘 수 있고, 끈 스위치의 규칙만 풀립니다.`;

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.value = `스위치 ${getHostToggleGroups().length + 1}`;
  const controlBox = "display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;margin-left:0;margin-right:0;";
  nameInput.style.cssText = controlBox + "padding:8px 10px;margin-bottom:8px;background:#09090b;color:#f4f4f5;border:1px solid #3f3f46;border-radius:6px;font-size:13px;outline:none;";

  const finish = (message) => {
    overlay.remove();
    if (typeof options.onDone === "function") options.onDone(message);
    else if (typeof Toast !== "undefined" && Toast.show) Toast.show(message);
  };

  const skippedNote = options.skipped
    ? ` URL·단축키 ${options.skipped}개는 제외했습니다.`
    : "";

  const createBtn = document.createElement("button");
  createBtn.type = "button";
  createBtn.textContent = "이 묶음으로 스위치 1개 만들기";
  createBtn.style.cssText = controlBox + "margin-bottom:6px;padding:8px 10px;border:none;border-radius:6px;background:#89b4fa;color:#11111b;font-weight:700;cursor:pointer;";
  createBtn.onclick = () => {
    const name = nameInput.value.trim() || `스위치 ${getHostToggleGroups().length + 1}`;
    createToggleGroups([{ name, rules: unique }]);
    finish(`"${name}" 스위치를 만들었습니다. 끄면 담긴 규칙만 풀립니다.${skippedNote}`);
  };

  card.appendChild(title);
  card.appendChild(desc);
  card.appendChild(nameInput);
  card.appendChild(createBtn);

  if (unique.length > 1) {
    const splitBtn = document.createElement("button");
    splitBtn.type = "button";
    splitBtn.textContent = `규칙마다 스위치 만들기 (${unique.length}개)`;
    splitBtn.style.cssText = controlBox + "margin-bottom:10px;padding:8px 10px;border:1px solid #3f3f46;border-radius:6px;background:#27272a;color:#f4f4f5;font-weight:600;cursor:pointer;";
    splitBtn.onclick = () => {
      createToggleGroups(unique.map((rule) => ({
        name: `${toggleTypeLabel(rule.type)} · ${shortToggleLabel(rule.selector)}`,
        rules: [rule]
      })));
      finish(`스위치 ${unique.length}개를 만들었습니다. 각각 따로 켜고 끌 수 있습니다.${skippedNote}`);
    };
    card.appendChild(splitBtn);
  }

  const groups = getHostToggleGroups();
  if (groups.length > 0) {
    const existTitle = document.createElement("div");
    existTitle.style.cssText = "margin:8px 0 6px;color:#a6adc8;font-size:12px;font-weight:600;";
    existTitle.textContent = "이미 있는 스위치에 추가";
    card.appendChild(existTitle);

    groups.forEach((group) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `${group.name || "스위치"} (${(group.rules || []).length})`;
      btn.style.cssText = controlBox + "margin-bottom:6px;padding:8px 10px;border:1px solid #313244;border-radius:6px;background:#1e1e2e;color:#f4f4f5;text-align:left;cursor:pointer;";
      btn.onclick = () => {
        const updated = addRulesToToggleGroup(group.id, unique);
        const name = updated ? updated.name : group.name;
        finish(`"${name}"에 ${unique.length}개를 담았습니다.${skippedNote}`);
      };
      card.appendChild(btn);
    });
  }

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "닫기";
  cancelBtn.style.cssText = controlBox + "margin-top:6px;padding:8px 10px;border:none;border-radius:6px;background:#313244;color:#cdd6f4;cursor:pointer;";
  cancelBtn.onclick = () => overlay.remove();

  card.appendChild(cancelBtn);
  overlay.appendChild(card);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  (document.body || document.documentElement).appendChild(overlay);
  nameInput.focus();
  nameInput.select();
}

function applyAdblockRulesSync(coverSelectors = [], displayNoneSelectors = [], customStyleList = []) {
  lastAppliedBundles = {
    cover: coverSelectors,
    hide: displayNoneSelectors,
    style: customStyleList
  };
  const disabledSelectors = getDisabledSelectorsByType();
  coverSelectors = filterRulesByDisabled(coverSelectors, disabledSelectors.cover);
  displayNoneSelectors = filterRulesByDisabled(displayNoneSelectors, disabledSelectors.hide);
  customStyleList = filterRulesByDisabled(customStyleList, disabledSelectors.custom);

  const colorCoverMap = {};

  if (Array.isArray(coverSelectors)) {
    coverSelectors.forEach(item => {
      if (!item) return;
      let sel = typeof item === 'string' ? item : item.selector;
      let col = (typeof item === 'object' && item.color) ? item.color : '#ffffff';
      if (!sel) return;
      sel = normalizeWildcardSelector(sel.trim());
      if (isExtendedSelector(sel)) return;
      if (!colorCoverMap[col]) colorCoverMap[col] = [];
      colorCoverMap[col].push(sel);
    });
  }

  const cleanHide = extractStringSelectors(displayNoneSelectors);
  const stdHide = cleanHide.filter(s => !isExtendedSelector(s));

  let cssString = "";

  Object.entries(colorCoverMap).forEach(([color, sels]) => {
    if (sels.length > 0) {
      const baseRules = sels.join(", ") + ` { position: relative !important; overflow: hidden !important; background-color: ${color} !important; color: transparent !important; }`;
      const overlayRules = sels.map(s => `${s}::after`).join(", ") + 
        ` { content: '' !important; display: block !important; position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; background-color: ${color} !important; z-index: 99999 !important; pointer-events: auto !important; }`;
      cssString += `${baseRules}\n${overlayRules}\n`;
    }
  });

  if (stdHide && stdHide.length > 0) {
    const hideRules = stdHide.join(", ") + " { display: none !important; }";
    cssString += `${hideRules}\n`;
  }

  if (customStyleList && customStyleList.length > 0) {
    customStyleList.forEach(item => {
      if (!item) return;
      const sel = typeof item === 'string' ? item : item.selector;
      const style = typeof item === 'string' ? '' : item.style;
      if (sel && style) {
        const normSel = normalizeWildcardSelector(sel);
        if (!isExtendedSelector(normSel)) {
          cssString += `${normSel} { ${style} }\n`;
        }
      }
    });
  }

  if (adblockStyleElement && adblockStyleElement.isConnected) {
    adblockStyleElement.textContent = cssString;
  } else if (cssString) {
    let existingStyle = document.getElementById("dynamic-ad-blocker-style");
    if (existingStyle) {
      existingStyle.textContent = cssString;
      adblockStyleElement = existingStyle;
    } else {
      adblockStyleElement = document.createElement("style");
      adblockStyleElement.type = "text/css";
      adblockStyleElement.id = "dynamic-ad-blocker-style";
      adblockStyleElement.appendChild(document.createTextNode(cssString));

      const inject = () => {
        if (document.documentElement) {
          document.documentElement.appendChild(adblockStyleElement);
        } else {
          setTimeout(inject, 1);
        }
      };
      inject();
    }
  }

  // 즉시 DOM 요소에 인라인 스타일 및 물리적 숨김 강제 적용 (확장 선택자 포함)
  const applyDirectStyles = () => {
    const cleanHide = extractStringSelectors(displayNoneSelectors);

    if (cleanHide && cleanHide.length > 0) {
      cleanHide.forEach((sel) => {
        try {
          querySelectorAllExtended(sel).forEach((el) => {
            if (isAdblockUiNode(el)) return;
            markStyled(el, "hide");
            el.setAttribute("data-adblock-hide", sel);
            el.style.setProperty("display", "none", "important");
            el.style.setProperty("visibility", "hidden", "important");
            el.style.setProperty("height", "0", "important");
            el.style.setProperty("min-height", "0", "important");
            el.style.setProperty("margin", "0", "important");
            el.style.setProperty("padding", "0", "important");
          });
        } catch (e) {}
      });
    }
    if (coverSelectors && coverSelectors.length > 0) {
      coverSelectors.forEach((item) => {
        if (!item) return;
        const sel = typeof item === 'string' ? item : item.selector;
        const col = (typeof item === 'object' && item.color) ? item.color : '#ffffff';
        if (!sel) return;
        try {
          const coverKey = normalizeWildcardSelector(sel.trim());
          querySelectorAllExtended(coverKey).forEach((el) => {
            if (isAdblockUiNode(el)) return;
            markStyled(el, "cover");
            el.setAttribute("data-adblock-cover", coverKey);
            el.style.setProperty("position", "relative", "important");
            el.style.setProperty("overflow", "hidden", "important");
            el.style.setProperty("background-color", col, "important");
            el.style.setProperty("color", "transparent", "important");
          });
        } catch (e) {}
      });
    }
    if (customStyleList && customStyleList.length > 0) {
      customStyleList.forEach(item => {
        if (!item) return;
        const sel = typeof item === 'string' ? item : item.selector;
        const style = typeof item === 'string' ? '' : item.style;
        if (sel && style) {
          const normSel = normalizeWildcardSelector(sel);
          if (isExtendedSelector(normSel)) {
            try {
              querySelectorAllExtended(normSel).forEach(el => {
                if (isAdblockUiNode(el)) return;
                markStyled(el, "custom", stylePropsFromText(style));
                el.setAttribute("data-adblock-style", normSel);
                el.style.cssText += `; ${style}`;
              });
            } catch (e) {}
          }
        }
      });
    }
  };

  revertDisabledInlineStyles(lastAppliedBundles, disabledSelectors);
  applyDirectStyles();

  if (window.top === window.self) {
    console.log(
      `[Dynamic Ad Blocker] 적용된 광고 셀렉터 (색상 덮기: ${coverSelectors.length}, 영역 제거: ${displayNoneSelectors.length})`,
    );
  }

  if (adblockObserver) {
    adblockObserver.disconnect();
  }

  adblockObserver = new MutationObserver(() => {
    applyDirectStyles();
  });

  const startObserver = () => {
    const targetNode = document.body || document.documentElement;
    if (targetNode) {
      adblockObserver.observe(targetNode, {
        childList: true,
        subtree: true,
      });
    } else {
      setTimeout(startObserver, 10);
    }
  };
  startObserver();
}

function escapeAttrValue(value) {
  const text = String(value == null ? "" : value);
  if (window.CSS && typeof CSS.escape === "function") return CSS.escape(text);
  return text.replace(/["\\]/g, "\\$&");
}

function buildSelectSelector(selectEl) {
  if (!selectEl) return "";
  const label = selectEl.getAttribute("aria-label");
  if (label) return `select[aria-label="${escapeAttrValue(label)}"]`;
  if (selectEl.name) return `select[name="${escapeAttrValue(selectEl.name)}"]`;
  if (selectEl.id) return `select#${escapeAttrValue(selectEl.id)}`;
  return getUniqueSelector(selectEl);
}

function forceSelectValue(select, value) {
  if (!select || select.tagName !== "SELECT") return false;
  const next = String(value);
  if (select.value === next) return false;
  const hasOption = Array.from(select.options || []).some((opt) => opt.value === next);
  if (!hasOption) return false;

  const tracker = select._valueTracker;
  if (tracker && typeof tracker.setValue === "function") {
    tracker.setValue(next === "" ? "adblock-prev" : "");
  }

  const prototype = Object.getPrototypeOf(select);
  const prototypeSetter = Object.getOwnPropertyDescriptor(prototype, "value");
  if (prototypeSetter && prototypeSetter.set) prototypeSetter.set.call(select, next);
  else select.value = next;

  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function forceSetInputValue(el, value) {
  if (!el || (typeof isAdblockUiNode === 'function' && isAdblockUiNode(el))) return false;
  const tag = el.tagName ? String(el.tagName).toUpperCase() : '';
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
  const next = value == null ? '' : String(value);

  let proto = null;
  try {
    if (tag === 'TEXTAREA' && typeof HTMLTextAreaElement !== 'undefined') proto = HTMLTextAreaElement.prototype;
    else if (typeof HTMLInputElement !== 'undefined') proto = HTMLInputElement.prototype;
  } catch (e) {}

  const tracker = el._valueTracker;
  if (tracker && typeof tracker.setValue === 'function') {
    try { tracker.setValue(next === '' ? 'adblock-prev' : ''); } catch (e) {}
  }

  const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
  if (desc && typeof desc.set === 'function') desc.set.call(el, next);
  else el.value = next;

  try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
  try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
  return true;
}

let selectValueObserver = null;
let activeSelectValueRules = [];

function applySelectValueRules(list) {
  activeSelectValueRules = Array.isArray(list) ? list.filter((rule) => rule && rule.selector && rule.value != null) : [];

  const run = () => {
    activeSelectValueRules.forEach((rule) => {
      let nodes = [];
      try { nodes = querySelectorAllExtended(rule.selector); } catch (e) { nodes = []; }
      nodes.forEach((el) => {
        if (isAdblockUiNode(el)) return;
        forceSelectValue(el, rule.value);
      });
    });
  };

  run();
  if (selectValueObserver) {
    selectValueObserver.disconnect();
    selectValueObserver = null;
  }
  if (activeSelectValueRules.length === 0) return;

  selectValueObserver = new MutationObserver(() => run());
  const start = () => {
    const target = document.body || document.documentElement;
    if (target) {
      selectValueObserver.observe(target, { childList: true, subtree: true });
    } else {
      setTimeout(start, 50);
    }
  };
  start();
}

const ACTION_INTERVAL_MIN_MS = 500;
let actionEngineSerial = 0;
let actionRuntime = null;
let activeActionMenuIds = [];
const actionMenuHandlers = new Map();

function hashString(value) {
  const str = String(value || '');
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
  }
  return (hash >>> 0).toString(36);
}

function actionRuleKey(item) {
  if (!item || typeof item !== 'object') return '';
  let when = '';
  let action = '';
  try { when = JSON.stringify(item.when || null); } catch (e) { when = ''; }
  try { action = JSON.stringify(item.do || null); } catch (e) { action = ''; }
  return [item.name || '', when, action, item.once ? '1' : '0'].join('\n');
}

function deduplicateActionList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  list.forEach((item) => {
    if (!item || typeof item !== 'object' || (!item.when && !item.do)) return;
    const key = actionRuleKey(item);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(item);
  });
  return result;
}

function describeActionRule(item) {
  if (!item || typeof item !== 'object') return '동작';
  const when = item.when && typeof item.when === 'object' ? item.when : {};
  const whenType = when.type ? String(when.type) : 'action';
  let detail = when.selector || when.key || when.keys || '';
  if (Array.isArray(detail)) detail = detail.join(',');
  if (!detail && whenType === 'load' && when.delay != null) detail = String(when.delay) + 'ms';
  if (!detail && whenType === 'interval') {
    const ms = when.interval != null ? when.interval : (when.ms != null ? when.ms : when.delay);
    if (ms != null) detail = String(ms) + 'ms';
  }
  const doPart = Array.isArray(item.do)
    ? ('steps×' + item.do.length)
    : (item.do && item.do.type ? String(item.do.type) : 'do');
  const name = item.name ? String(item.name) + ' — ' : '';
  return name + whenType + (detail ? '(' + detail + ')' : '') + ' → ' + doPart;
}

function actionIntervalMs(when) {
  const raw = when ? (when.interval != null ? when.interval : (when.ms != null ? when.ms : when.delay)) : null;
  const n = Number(raw);
  if (!isFinite(n) || n <= 0) return 1000;
  if (n < ACTION_INTERVAL_MIN_MS) {
    console.warn('[Dynamic Ad Blocker] interval ' + n + 'ms is below ' + ACTION_INTERVAL_MIN_MS + 'ms; using ' + ACTION_INTERVAL_MIN_MS + 'ms.');
    return ACTION_INTERVAL_MIN_MS;
  }
  return n;
}

function queryActionElements(selector) {
  if (!selector || typeof selector !== 'string') return [];
  const norm = typeof normalizeWildcardSelector === 'function' ? normalizeWildcardSelector(selector.trim()) : selector.trim();
  try {
    return querySelectorAllExtended(norm) || [];
  } catch (e) {
    return [];
  }
}

function sandboxWjlApi() {
  const api = {};
  function put(name, fn) {
    if (typeof fn === 'function') api[name] = fn;
  }
  put('cssToObject', typeof cssToObject === 'function' ? cssToObject : null);
  put('objectToCss', typeof objectToCss === 'function' ? objectToCss : null);
  put('queryStringToObject', typeof queryStringToObject === 'function' ? queryStringToObject : null);
  put('objectToQueryString', typeof objectToQueryString === 'function' ? objectToQueryString : null);
  put('waitFor', typeof waitFor === 'function' ? waitFor : null);
  put('waitForSeconds', typeof waitForSeconds === 'function' ? waitForSeconds : null);
  put('waitForSelector', typeof waitForSelector === 'function' ? waitForSelector : null);
  put('findElement', typeof findElement === 'function' ? findElement : null);
  put('findElements', typeof findElements === 'function' ? findElements : null);
  put('findElementByTextContent', typeof findElementByTextContent === 'function' ? findElementByTextContent : null);
  put('findElementsByTextContent', typeof findElementsByTextContent === 'function' ? findElementsByTextContent : null);
  put('findElementByProperty', typeof findElementByProperty === 'function' ? findElementByProperty : null);
  put('findElementsByProperty', typeof findElementsByProperty === 'function' ? findElementsByProperty : null);
  put('triggerToElement', typeof triggerToElement === 'function' ? triggerToElement : null);
  put('clickToElement', typeof clickToElement === 'function' ? clickToElement : null);
  put('useKeyPress', typeof useKeyPress === 'function' ? useKeyPress : null);
  put('useKeysPress', typeof useKeysPress === 'function' ? useKeysPress : null);
  put('useGetKeyPress', typeof useGetKeyPress === 'function' ? useGetKeyPress : null);
  put('useGetKeysPress', typeof useGetKeysPress === 'function' ? useGetKeysPress : null);
  put('bindUniversalButton', typeof bindUniversalButton === 'function' ? bindUniversalButton : null);
  put('bindUniversalButtonAsync', typeof bindUniversalButtonAsync === 'function' ? bindUniversalButtonAsync : null);
  if (typeof Toast !== 'undefined' && Toast) api.Toast = Toast;
  if (typeof useDownload !== 'undefined' && useDownload) api.useDownload = useDownload;
  const registry = readBinderRegistry();
  if (registry) api.bound = registry;
  return api;
}

function resolveWjlFunction(path) {
  const parts = String(path || '').split('.').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const api = sandboxWjlApi();
  let cursor = Object.prototype.hasOwnProperty.call(api, parts[0]) ? api[parts[0]] : undefined;
  if (cursor == null) {
    try { cursor = window[parts[0]]; } catch (e) { cursor = null; }
  }
  let owner = undefined;
  for (let i = 1; i < parts.length && cursor != null; i++) {
    owner = cursor;
    cursor = cursor[parts[i]];
  }
  if (typeof cursor !== 'function') return null;
  // Toast.success 처럼 객체 메서드는 소유 객체를 this 로 묶어야 동작한다
  return owner ? cursor.bind(owner) : cursor;
}

// 단축키 모달의 함수 이름 목록용. 최상위 함수와 한 단계 아래 함수(Toast.success 등)를 모은다.
function listWjlFunctionNames() {
  const api = sandboxWjlApi();
  const names = [];
  Object.keys(api).forEach((key) => {
    const value = api[key];
    if (typeof value === 'function') {
      names.push(key);
    } else if (value && typeof value === 'object') {
      Object.keys(value).forEach((sub) => {
        if (typeof value[sub] === 'function') names.push(key + '.' + sub);
      });
    }
  });
  return names.sort();
}

function actionElements(action, ctx) {
  const selector = action && action.selector ? String(action.selector) : '';
  const ctxSelector = ctx && ctx.selector ? String(ctx.selector) : '';
  if (ctx && ctx.el && (!selector || selector === ctxSelector)) return [ctx.el];
  if (selector) return queryActionElements(selector);
  if (ctx && ctx.el) return [ctx.el];
  if (ctxSelector) return queryActionElements(ctxSelector);
  return [];
}

function compileActionCode(code) {
  const source = String(code || '');
  const params = ['el', 'targetElement', 'e', 'event', 'WJL', 'wjl'];
  try {
    return new Function(...params, source);
  } catch (err) {
    if (!/\bawait\b/.test(source)) throw err;
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    return new AsyncFunction(...params, source);
  }
}

function actionRetriesUntilReady(action) {
  if (!action) return false;
  if (Array.isArray(action)) return action.some(actionRetriesUntilReady);
  const type = action.type ? String(action.type) : '';
  return type === 'select' || type === 'setValue';
}

// Gist의 code 액션은 유저스크립트 권한으로 실행된다. 토큰이 있는 Gist는 비공개로 둔다.
async function runAction(action, ctx) {
  if (action == null) return false;
  if (Array.isArray(action)) {
    let ok = true;
    for (let i = 0; i < action.length; i++) {
      const stepOk = await runAction(action[i], ctx || {});
      if (stepOk === false) ok = false;
    }
    return ok;
  }
  if (typeof action !== 'object') return false;

  const type = action.type
    ? String(action.type)
    : (action.code ? 'code' : (action.fn ? 'wjl' : 'click'));
  const context = ctx || {};

  if (type === 'click') {
    const nodes = actionElements(action, context).filter((el) => el && !(typeof isAdblockUiNode === 'function' && isAdblockUiNode(el)));
    if (nodes.length === 0) return false;
    nodes.forEach((el) => {
      try { if (typeof el.click === 'function') el.click(); } catch (e) {}
    });
    return true;
  }

  if (type === 'select') {
    const nodes = actionElements(action, context);
    let ok = false;
    nodes.forEach((el) => {
      if (!el || (typeof isAdblockUiNode === 'function' && isAdblockUiNode(el))) return;
      if (forceSelectValue(el, action.value)) ok = true;
    });
    return ok;
  }

  if (type === 'setValue') {
    const nodes = actionElements(action, context);
    let ok = false;
    nodes.forEach((el) => {
      if (forceSetInputValue(el, action.value)) ok = true;
    });
    return ok;
  }

  if (type === 'wjl') {
    const fn = resolveWjlFunction(action.fn || action.name);
    if (typeof fn !== 'function') {
      console.warn('[Dynamic Ad Blocker] WJL function not found:', action.fn || action.name);
      return false;
    }
    const args = Array.isArray(action.args) ? action.args : (action.args == null ? [] : [action.args]);
    await fn.apply(undefined, args);
    return true;
  }

  if (type === 'code') {
    if (!action.code) return false;
    const fn = compileActionCode(action.code);
    const el = context.el || null;
    const event = context.event || context.e || null;
    const api = sandboxWjlApi();
    const result = fn(el, el, event, event, api, api);
    if (result && typeof result.then === 'function') await result;
    return true;
  }

  console.warn('[Dynamic Ad Blocker] Unknown action type:', type);
  return false;
}

function runShortcutAction(sc, event, targetVal) {
  let el = null;
  try {
    const found = targetVal ? querySelectorAllExtended(targetVal) : [];
    el = found.length > 0 ? found[0] : null;
    if (!el && targetVal) {
      try { el = document.querySelector(targetVal); } catch (e) {}
    }
  } catch (e) {}
  if (sc && sc.fn) {
    return runAction({ type: 'wjl', fn: sc.fn, args: Array.isArray(sc.args) ? sc.args : [] }, { el: el, event: event, selector: targetVal || '' });
  }
  if (sc && (sc.isFunc || sc.code)) {
    return runAction({ type: 'code', code: sc.code || '' }, { el: el, event: event, selector: targetVal || '' });
  }
  return runAction({ type: 'click' }, { el: el, event: event });
}

function syncActionMenus(entries) {
  const next = Array.isArray(entries) ? entries : [];
  const nextIds = new Set();
  next.forEach((entry) => {
    if (!entry || !entry.id || typeof registerMenuCommand !== 'function') return;
    nextIds.add(entry.id);
    actionMenuHandlers.set(entry.id, entry.callback);
    registerMenuCommand(entry.id, entry.caption, function actionMenuClick() {
      const fn = actionMenuHandlers.get(entry.id);
      if (typeof fn === 'function') fn();
    }, entry.autoClose !== false);
  });
  activeActionMenuIds.forEach((id) => {
    if (nextIds.has(id)) return;
    actionMenuHandlers.delete(id);
    if (typeof unregisterMenuCommand === 'function') unregisterMenuCommand(id);
  });
  activeActionMenuIds = Array.from(nextIds);
}

function ensureUrlChangeHook() {
  if (window.__adblockHistoryHooked) return;
  window.__adblockHistoryHooked = true;
  if (!Array.isArray(window.__adblockUrlChangeListeners)) window.__adblockUrlChangeListeners = [];
  const notify = () => {
    const list = window.__adblockUrlChangeListeners || [];
    for (let i = 0; i < list.length; i++) {
      try { list[i](String(location.href)); } catch (e) {}
    }
  };
  ['pushState', 'replaceState'].forEach((name) => {
    const orig = history && history[name];
    if (typeof orig !== 'function' || !history) return;
    history[name] = function () {
      const result = orig.apply(this, arguments);
      notify();
      return result;
    };
  });
  window.addEventListener('popstate', notify);
  window.addEventListener('hashchange', notify);
}

function collectMatchedActionRules(activeRules) {
  const currentHost = (window.location && (window.location.host || window.location.hostname)) || '';
  const matched = [];
  (activeRules || []).forEach((rule) => {
    if (!rule || !rule.host || !Array.isArray(rule.actionList)) return;
    const ruleHost = String(rule.host).replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (typeof isMatch === 'function' && isMatch(ruleHost, currentHost)) matched.push.apply(matched, rule.actionList);
  });
  return deduplicateActionList(matched);
}

function stopActionEngine() {
  const current = actionRuntime;
  actionRuntime = null;
  if (current && current.cleanups) {
    current.cleanups.forEach((fn) => { try { fn(); } catch (e) {} });
  }
}

function startActionEngine(activeRules, bindKey) {
  stopActionEngine();
  const rules = collectMatchedActionRules(activeRules);
  const runtime = {
    id: ++actionEngineSerial,
    cleanups: [],
    fired: new Set(),
    seen: new Map(),
    alive: true
  };
  actionRuntime = runtime;
  if (rules.length === 0) {
    if (window.top === window.self) syncActionMenus([]);
    return;
  }

  const isAlive = () => actionRuntime && actionRuntime.id === runtime.id;
  const menuEntries = [];
  const appearRules = [];

  const runRule = (rule, ruleKey, extraCtx) => {
    if (!isAlive() || runtime.fired.has(ruleKey)) return Promise.resolve(false);
    const retryLater = actionRetriesUntilReady(rule.do);
    if (rule.once && !retryLater) runtime.fired.add(ruleKey);
    return Promise.resolve(runAction(rule.do, Object.assign({ rule: rule }, extraCtx || {}))).then((ok) => {
      if (isAlive() && rule.once && ok !== false) runtime.fired.add(ruleKey);
      return ok;
    }).catch((err) => {
      console.error('[Dynamic Ad Blocker] action error:', rule && rule.name ? rule.name : ruleKey, err);
      return false;
    });
  };

  rules.forEach((rule) => {
    if (!rule || !rule.do) return;
    const when = rule.when && typeof rule.when === 'object' ? rule.when : {};
    const type = String(when.type || '').toLowerCase();
    const ruleKey = actionRuleKey(rule) || ('action-' + hashString(describeActionRule(rule)));

    if (type === 'load') {
      const delay = Math.max(0, Number(when.delay) || 0);
      let timer = null;
      const fire = () => {
        if (!isAlive()) return;
        timer = setTimeout(() => { runRule(rule, ruleKey, {}); }, delay);
      };
      if (document.readyState === 'complete') fire();
      else {
        const onLoad = () => fire();
        window.addEventListener('load', onLoad);
        runtime.cleanups.push(() => window.removeEventListener('load', onLoad));
      }
      runtime.cleanups.push(() => { if (timer) clearTimeout(timer); });
      return;
    }

    if (type === 'appear') {
      if (!when.selector) {
        console.warn('[Dynamic Ad Blocker] appear action missing selector:', rule.name || ruleKey);
        return;
      }
      appearRules.push({ rule: rule, ruleKey: ruleKey });
      return;
    }

    if (type === 'urlchange') {
      ensureUrlChangeHook();
      const onUrl = () => { runRule(rule, ruleKey, { url: String(location.href) }); };
      if (!Array.isArray(window.__adblockUrlChangeListeners)) window.__adblockUrlChangeListeners = [];
      window.__adblockUrlChangeListeners.push(onUrl);
      runtime.cleanups.push(() => {
        window.__adblockUrlChangeListeners = (window.__adblockUrlChangeListeners || []).filter((fn) => fn !== onUrl);
      });
      return;
    }

    if (type === 'interval') {
      const ms = actionIntervalMs(when);
      let timer = null;
      let running = false;
      const stop = () => { if (timer) clearTimeout(timer); timer = null; };
      const schedule = () => {
        stop();
        if (!isAlive() || runtime.fired.has(ruleKey)) return;
        timer = setTimeout(tick, ms);
      };
      const tick = () => {
        if (!isAlive() || runtime.fired.has(ruleKey) || running) {
          if (!running) schedule();
          return;
        }
        running = true;
        runRule(rule, ruleKey, {}).then(() => {
          running = false;
          schedule();
        });
      };
      runtime.cleanups.push(stop);
      schedule();
      return;
    }

    if (type === 'menu') {
      if (window.top !== window.self) return;
      const caption = rule.name ? String(rule.name) : describeActionRule(rule);
      menuEntries.push({
        id: 'adblock-action-' + hashString(ruleKey),
        caption: caption,
        autoClose: true,
        callback: () => { runRule(rule, ruleKey, {}); }
      });
      return;
    }

    if (type === 'key') {
      const spec = when.key || when.keys;
      if (!spec || typeof bindKey !== 'function') {
        if (!spec) console.warn('[Dynamic Ad Blocker] key action missing key:', rule.name || ruleKey);
        return;
      }
      const unbind = bindKey(spec, (event) => {
        if (event) {
          try {
            if (event.__adblockActionRan) return;
            event.__adblockActionRan = true;
          } catch (e) {}
        }
        runRule(rule, ruleKey, { event: event, selector: when.selector || '' });
      });
      if (typeof unbind === 'function') runtime.cleanups.push(unbind);
      return;
    }

    if (type) console.warn('[Dynamic Ad Blocker] Unknown action trigger:', type);
  });

  if (appearRules.length > 0) {
    const scanAppear = () => {
      if (!isAlive()) return;
      appearRules.forEach((entry) => {
        if (runtime.fired.has(entry.ruleKey)) return;
        const selector = entry.rule.when.selector;
        let nodes = [];
        try { nodes = queryActionElements(selector); } catch (e) { nodes = []; }
        let state = runtime.seen.get(entry.ruleKey);
        if (!state) {
          state = new WeakMap();
          runtime.seen.set(entry.ruleKey, state);
        }
        nodes.forEach((el) => {
          if (runtime.fired.has(entry.ruleKey)) return;
          if (!el || (typeof isAdblockUiNode === 'function' && isAdblockUiNode(el))) return;
          if (state.get(el) === 'done' || state.get(el) === 'run') return;
          state.set(el, 'run');
          runRule(entry.rule, entry.ruleKey, { el: el, selector: selector }).then((ok) => {
            if (!isAlive()) return;
            if (ok === false && actionRetriesUntilReady(entry.rule.do)) state.delete(el);
            else state.set(el, 'done');
          });
        });
      });
    };
    let scheduled = false;
    const scheduleScan = () => {
      if (scheduled || !isAlive()) return;
      scheduled = true;
      const flush = () => {
        scheduled = false;
        scanAppear();
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
      else setTimeout(flush, 16);
    };
    scanAppear();
    let observer = null;
    try {
      observer = new MutationObserver(() => scheduleScan());
    } catch (e) {}
    const start = () => {
      if (!observer || !isAlive()) return;
      const target = document.body || document.documentElement;
      if (target) observer.observe(target, { childList: true, subtree: true });
      else setTimeout(start, 50);
    };
    start();
    runtime.cleanups.push(() => { if (observer) observer.disconnect(); });

    ensureUrlChangeHook();
    const rescan = () => scheduleScan();
    if (!Array.isArray(window.__adblockUrlChangeListeners)) window.__adblockUrlChangeListeners = [];
    window.__adblockUrlChangeListeners.push(rescan);
    runtime.cleanups.push(() => {
      window.__adblockUrlChangeListeners = (window.__adblockUrlChangeListeners || []).filter((fn) => fn !== rescan);
    });
  }

  if (window.top === window.self) syncActionMenus(menuEntries);

  console.log('[Dynamic Ad Blocker] actionList ' + rules.length + '개 적용 (appear ' + appearRules.length + ', menu ' + menuEntries.length + ')');
}

function showSelectValueDialog(selectEl, onConfirm) {
  const existing = document.getElementById("adblock-select-value-modal");
  if (existing) existing.remove();

  const selector = buildSelectSelector(selectEl);
  const options = Array.from(selectEl.options || []);
  if (!selector || options.length === 0) {
    if (typeof Toast !== "undefined" && Toast.show) Toast.show("선택 가능한 옵션이 없습니다.");
    return;
  }

  const overlay = document.createElement("div");
  overlay.id = "adblock-select-value-modal";
  overlay.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;overflow:hidden;";

  const card = document.createElement("div");
  card.style.cssText = "width:100%;max-width:420px;max-height:min(80vh,560px);overflow-x:hidden;overflow-y:auto;background:#18181b;color:#f4f4f5;border:1px solid #3f3f46;border-radius:12px;padding:16px;font-family:system-ui,-apple-system,sans-serif;font-size:13px;box-shadow:0 20px 40px rgba(0,0,0,0.5);box-sizing:border-box;";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:700;font-size:14px;margin-bottom:6px;";
  title.textContent = "값선택";

  const desc = document.createElement("div");
  desc.style.cssText = "color:#a1a1aa;font-size:12px;line-height:1.45;margin-bottom:12px;word-break:break-all;";
  desc.textContent = selector;

  card.appendChild(title);
  card.appendChild(desc);

  options.forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const current = opt.value === selectEl.value;
    btn.textContent = `${opt.textContent.trim() || opt.value}${current ? " (현재)" : ""}`;
    btn.style.cssText = "display:block;width:100%;max-width:100%;box-sizing:border-box;margin:0 0 6px;padding:8px 10px;border:1px solid #3f3f46;border-radius:6px;background:" + (current ? "#0284c7" : "#27272a") + ";color:#f4f4f5;text-align:left;cursor:pointer;font-weight:600;";
    btn.onclick = () => {
      overlay.remove();
      if (typeof onConfirm === "function") {
        onConfirm({
          selector,
          value: opt.value,
          optionLabel: (opt.textContent || opt.value || "").trim()
        });
      }
    };
    card.appendChild(btn);
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "닫기";
  cancelBtn.style.cssText = "display:block;width:100%;max-width:100%;box-sizing:border-box;margin-top:6px;padding:8px 10px;border:none;border-radius:6px;background:#313244;color:#cdd6f4;cursor:pointer;";
  cancelBtn.onclick = () => overlay.remove();
  card.appendChild(cancelBtn);

  overlay.appendChild(card);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  (document.body || document.documentElement).appendChild(overlay);
}

function applyAdblockRules(coverSelectors = [], displayNoneSelectors = [], customStyleList = []) {
  applyAdblockRulesSync(coverSelectors, displayNoneSelectors, customStyleList);
}

function initRuntimeAdblockHooks() {

  // 1. GM_webRequest를 이용한 네트워크 수준 사전 차단
  if (typeof GM_webRequest !== 'undefined') {
    const defaultBlockedUrls = [
      '*://*.googlesyndication.com/*',
      '*://*.doubleclick.net/*',
      '*://*.googletagservices.com/*',
      '*://*.google-analytics.com/*',
      '*://*.popads.net/*',
      '*://*.exoclick.com/*',
      '*://*.a-ads.com/*'
    ];

    // 로컬 캐시에서 사용자가 등록한 차단 패턴들을 수집
    const localRules = GM_getValue("cachedRules", []);
    const customBlockedUrls = [];
    localRules.forEach(rule => {
      if (rule.blockedUrlPatterns && Array.isArray(rule.blockedUrlPatterns)) {
        rule.blockedUrlPatterns.forEach(pattern => {
          if (pattern && typeof pattern === 'string') {
            customBlockedUrls.push(pattern);
          }
        });
      }
    });

    // 중복 제거 및 최종 패턴 구성
    const allBlockedPatterns = Array.from(new Set([...defaultBlockedUrls, ...customBlockedUrls]));
    
    const webRequestRules = allBlockedPatterns.map(pattern => ({
      selector: pattern,
      action: 'cancel'
    }));

    GM_webRequest(webRequestRules, function(info) {
      console.log(`[Dynamic Ad Blocker] Blocked request: ${info.url}`);
    });
  }

  // 2. 동기적 극초기 적용 (캐시 로드 - 매칭되는 모든 규칙 수집)
  const currentHost = window.location.host || window.location.hostname;
  let rulesArray = GM_getValue("cachedRules", []);

  if (window.top === window.self) {
    let combinedCover = [];
    let combinedHide = [];
    let combinedStyle = [];
    let combinedSelectValues = [];

    rulesArray.forEach((v) => {
      const ruleHost = (v.host || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (isMatch(ruleHost, currentHost)) {
        if (v.selectorList) combinedCover.push(...v.selectorList);
        if (v.displayNoneSelectorList) combinedHide.push(...v.displayNoneSelectorList);
        if (v.customStyleList) combinedStyle.push(...v.customStyleList);
        if (v.selectValueList) combinedSelectValues.push(...v.selectValueList);
      }
    });

    if (combinedCover.length > 0 || combinedHide.length > 0 || combinedStyle.length > 0) {
      applyAdblockRulesSync(combinedCover, combinedHide, combinedStyle);
      console.log(`[Dynamic Ad Blocker] 극초기 캐시 적용 완료 (색상덮기: ${combinedCover.length}, 영역제거: ${combinedHide.length})`);
    }
    if (combinedSelectValues.length > 0) {
      applySelectValueRules(combinedSelectValues);
    }
  }

  // 3. 자바스크립트 API 및 DOM 런타임 프록시 차단 (이중 방어선)
  const blockDomains = [];
  const defaultDomains = [
    'googlesyndication.com',
    'doubleclick.net',
    'googletagservices.com',
    'google-analytics.com',
    'popads.net',
    'exoclick.com',
    'a-ads.com'
  ];
  blockDomains.push(...defaultDomains);

  rulesArray.forEach(rule => {
    if (rule.blockedUrlPatterns && Array.isArray(rule.blockedUrlPatterns)) {
      rule.blockedUrlPatterns.forEach(pattern => {
        if (pattern && typeof pattern === 'string') {
          const domain = pattern
            .replace(/^\*:\/\/\*\./, '')
            .replace(/^\*:\/\//, '')
            .split('/')[0];
          if (domain) {
            blockDomains.push(domain);
          }
        }
      });
    }
  });

  const uniqueBlockDomains = Array.from(new Set(blockDomains));

  if (window.fetch) {
    const originalFetch = window.fetch;
    window.fetch = function(input, init) {
      const url = typeof input === 'string' ? input : (input instanceof Request ? input.url : '');
      if (url && uniqueBlockDomains.some(domain => url.includes(domain))) {
        console.log(`[Dynamic Ad Blocker] Blocked fetch request: ${url}`);
        return Promise.reject(new TypeError('Failed to fetch (Ad Blocked by Proxy)'));
      }
      return originalFetch.apply(this, arguments);
    };
  }

  const originalXHROpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    if (url && typeof url === 'string' && uniqueBlockDomains.some(domain => url.includes(domain))) {
      console.log(`[Dynamic Ad Blocker] Blocked XHR request: ${url}`);
      this.abort();
      return;
    }
    return originalXHROpen.apply(this, arguments);
  };

  function isSafeOrExtensionUrl(url) {
    if (!url || typeof url !== 'string') return true;
    const lower = url.trim().toLowerCase();
    return (
      lower.startsWith('chrome-extension://') ||
      lower.startsWith('moz-extension://') ||
      lower.startsWith('safari-extension://') ||
      lower.startsWith('edge-extension://') ||
      lower.startsWith('about:') ||
      lower.startsWith('blob:') ||
      lower.startsWith('data:') ||
      lower.startsWith('javascript:')
    );
  }

  // Element.prototype.setAttribute 안전 차단
  if (typeof Element !== 'undefined' && Element.prototype && Element.prototype.setAttribute) {
    const origSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      if (name && typeof name === 'string' && name.toLowerCase() === 'src') {
        const strVal = typeof value === 'string' ? value : String(value || '');
        if (strVal && !isSafeOrExtensionUrl(strVal) && uniqueBlockDomains.some(domain => strVal.includes(domain))) {
          console.log(`[Dynamic Ad Blocker] Blocked setAttribute(src): ${strVal}`);
          return;
        }
      }
      return origSetAttribute.apply(this, arguments);
    };
  }

  // HTMLScriptElement, HTMLImageElement, HTMLIFrameElement prototype.src 안전 훅
  function hookElementSrc(elementClass) {
    if (typeof elementClass === 'undefined' || !elementClass || !elementClass.prototype) return;
    const desc = Object.getOwnPropertyDescriptor(elementClass.prototype, 'src');
    if (!desc || !desc.set || !desc.get) return;

    Object.defineProperty(elementClass.prototype, 'src', {
      get: function() {
        try {
          const val = desc.get.call(this);
          return typeof val === 'string' ? val : String(val || '');
        } catch (e) {
          return '';
        }
      },
      set: function(val) {
        const strVal = typeof val === 'string' ? val : String(val || '');
        if (strVal && !isSafeOrExtensionUrl(strVal) && uniqueBlockDomains.some(domain => strVal.includes(domain))) {
          console.log(`[Dynamic Ad Blocker] Blocked prototype setter(src): ${strVal}`);
          return;
        }
        try {
          desc.set.call(this, val);
        } catch (e) {}
      },
      configurable: true,
      enumerable: desc.enumerable
    });
  }

  try {
    if (typeof HTMLScriptElement !== 'undefined') hookElementSrc(HTMLScriptElement);
    if (typeof HTMLImageElement !== 'undefined') hookElementSrc(HTMLImageElement);
    if (typeof HTMLIFrameElement !== 'undefined') hookElementSrc(HTMLIFrameElement);
  } catch (e) {}

  // (4) HTML 파서에 의해 삽입되는 정적 리소스 태그 관찰 차단 (MutationObserver)
  const domObserver = new MutationObserver((mutations) => {
    mutations.forEach(mutation => {
      mutation.addedNodes.forEach(node => {
        if (node.nodeType === 1) {
          const tag = node.tagName.toLowerCase();
          if (tag === 'script' || tag === 'iframe' || tag === 'img') {
            const src = node.src || node.getAttribute('src');
            if (src && typeof src === 'string' && !isSafeOrExtensionUrl(src) && uniqueBlockDomains.some(domain => src.includes(domain))) {
              console.log(`[Dynamic Ad Blocker] Blocked static node via Observer: <${tag} src="${src}">`);
              node.removeAttribute('src');
              node.remove();
            }
          }
          
          const subResources = node.querySelectorAll('script, iframe, img');
          subResources.forEach(sub => {
            const src = sub.src || sub.getAttribute('src');
            if (src && typeof src === 'string' && !isSafeOrExtensionUrl(src) && uniqueBlockDomains.some(domain => src.includes(domain))) {
              console.log(`[Dynamic Ad Blocker] Blocked static subnode via Observer: <${sub.tagName} src="${src}">`);
              sub.removeAttribute('src');
              sub.remove();
            }
          });
        }
      });
    });
  });

  const startDomObserver = () => {
    const target = document.body || document.documentElement;
    if (target) {
      domObserver.observe(target, {
        childList: true,
        subtree: true
      });
    } else {
      setTimeout(startDomObserver, 10);
    }
  };
  startDomObserver();
}

function showSelectorModal({ initialElement, initialSelector, type, authTitle, onConfirm, onCancel }) {
  const existingModal = document.getElementById("adblock-selector-modal");
  if (existingModal) existingModal.remove();

  let highlightContainer = document.getElementById("adblock-modal-highlight-container");
  if (!highlightContainer) {
    highlightContainer = document.createElement("div");
    highlightContainer.id = "adblock-modal-highlight-container";
    highlightContainer.style.cssText = `
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 0;
      pointer-events: none;
      z-index: 1000000;
    `;
    document.body.appendChild(highlightContainer);
  }

  let elementStack = initialElement ? [initialElement] : [];
  if (elementStack.length === 0 && initialSelector) {
    try {
      const found = querySelectorAllExtended(initialSelector);
      if (found.length > 0 && found[0]) {
        elementStack = [found[0]];
      }
    } catch (e) {}
  }
  let currentIndex = 0;
  const isAuthType = type === 'auth';
  const isShortcutType = type === 'shortcut';
  const isCoverType = type === 'cover';
  const isStyleType = type === 'style';

  const actionName = isAuthType
    ? (authTitle ? `${authTitle}` : '로그인 선택자')
    : (isShortcutType
      ? '단축키 지정'
      : (type === 'displayNone'
        ? '영역 제거(display:none)'
        : (type === 'style' ? '스타일 주입' : '색상 덮기')));

  const headerTitleColor = isAuthType
    ? '#06b6d4'
    : (isShortcutType ? '#cba6f7' : '#ff9800');

  const highlightBorder = isAuthType
    ? '2px dashed #06b6d4'
    : (isShortcutType ? '2px dashed #cba6f7' : '2px dashed #ff9800');

  const highlightBg = isAuthType
    ? 'rgba(6, 182, 212, 0.22)'
    : (isShortcutType ? 'rgba(203, 166, 247, 0.22)' : 'rgba(255, 152, 0, 0.18)');

  const defaultSel = initialSelector || (elementStack[0] ? (generateCandidateSelectors(elementStack[0])[0] || getUniqueSelector(elementStack[0])) : '선택자');
  // 요소 없이 연 함수 단축키 모달에는 기본 클릭 코드를 넣지 않는다
  const defaultFuncCode = (initialSelector || elementStack[0]) ? `document.querySelector("${defaultSel}").click();` : '';

  function createHighlightBox(rect) {
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;

    const box = document.createElement("div");
    box.style.cssText = `
      position: absolute;
      pointer-events: none;
      z-index: 1000000;
      border: ${highlightBorder};
      background-color: ${highlightBg};
      box-sizing: border-box;
      transition: all 0.15s ease-out;
      width: ${rect.width}px;
      height: ${rect.height}px;
      top: ${rect.top + scrollTop}px;
      left: ${rect.left + scrollLeft}px;
    `;
    return box;
  }

  function updateMultiOverlay(selectorStr, fallbackEl) {
    if (!highlightContainer) return;
    highlightContainer.innerHTML = "";

    let targetElements = [];
    const cleanSelector = selectorStr ? normalizeWildcardSelector(selectorStr.trim()) : "";

    if (cleanSelector) {
      try {
        const found = querySelectorAllExtended(cleanSelector);
        targetElements = found.filter(el => {
          if (!el || !el.getBoundingClientRect) return false;
          if (isAdblockUiNode(el)) return false;
          if (modalContainer && modalContainer.contains(el)) return false;
          if (highlightContainer.contains(el)) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
      } catch (e) {}
    }

    if (targetElements.length === 0 && fallbackEl && fallbackEl.getBoundingClientRect) {
      if (document.body.contains(fallbackEl)) {
        targetElements = [fallbackEl];
      }
    }

    const renderList = targetElements.slice(0, 100);
    const frag = document.createDocumentFragment();

    renderList.forEach(el => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        frag.appendChild(createHighlightBox(rect));
      }
    });

    highlightContainer.appendChild(frag);
  }

  const modalContainer = document.createElement("div");
  modalContainer.id = "adblock-selector-modal";
  modalContainer.style.cssText = `
    position: fixed;
    bottom: 24px;
    right: 24px;
    z-index: 1000002;
    width: 400px;
    max-width: calc(100vw - 32px);
    background: #18181b;
    color: #f4f4f5;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.15);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
    overflow: hidden;
    box-sizing: border-box;
  `;

  let livePreviewStyle = document.getElementById("adblock-live-style-preview");
  if (!livePreviewStyle) {
    livePreviewStyle = document.createElement("style");
    livePreviewStyle.id = "adblock-live-style-preview";
    (document.head || document.documentElement).appendChild(livePreviewStyle);
  }

  modalContainer.innerHTML = `
    <div id="adblock-modal-resizer-left" style="position: absolute; left: 0; top: 0; width: 6px; height: 100%; cursor: ew-resize; z-index: 10;" title="드래그하여 너비 조절"></div>
    <div id="adblock-modal-drag-handle" style="padding: 12px 16px; background: rgba(255, 255, 255, 0.05); border-bottom: 1px solid rgba(255, 255, 255, 0.1); display: flex; justify-content: space-between; align-items: center; user-select: none; cursor: grab;" title="드래그하여 옮깁니다. 놓으면 화면 절반을 기준으로 왼쪽 또는 오른쪽에 붙습니다.">
      <span style="font-weight: 600; font-size: 13px; color: ${headerTitleColor};">[${actionName}] 선택자 지정</span>
      <div style="display: flex; align-items: center; gap: 6px;">
        <button id="adblock-modal-toggle-pos" style="background: none; border: none; color: #a1a1aa; font-size: 13px; cursor: pointer; padding: 2px 4px; line-height: 1;" title="상단/하단 위치 전환">⬆️</button>
        <button id="adblock-modal-maximize" style="background: none; border: none; color: #a1a1aa; cursor: pointer; padding: 2px 4px; display: inline-flex; align-items: center; justify-content: center; line-height: 1;" title="높이 최대화 / 원래대로">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
        </button>
        <button id="adblock-modal-close" style="background: none; border: none; color: #a1a1aa; font-size: 18px; cursor: pointer; padding: 0 4px; line-height: 1;" title="닫기">&times;</button>
      </div>
    </div>
    <div id="adblock-modal-body-container" style="padding: 14px 16px; display: flex; flex-direction: column; flex: 1; overflow: hidden;">
      <div style="margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
        <span style="color: #a1a1aa; font-size: 12px; font-weight: 500;">요소 탐색:</span>
        <div style="display: flex; gap: 4px;">
          <button id="adblock-modal-parent-btn" style="padding: 5px 8px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 2px;" title="부모 요소로 이동">
            ▲ 부모
          </button>
          <button id="adblock-modal-child-btn" style="padding: 5px 8px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 2px;" disabled title="자식 요소로 이동">
            ▼ 자식
          </button>
          <button id="adblock-modal-prev-btn" style="padding: 5px 8px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 2px;" disabled title="이전 형제 요소로 이동">
            ◀ 이전
          </button>
          <button id="adblock-modal-next-btn" style="padding: 5px 8px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 11px; cursor: pointer; font-weight: 500; display: flex; align-items: center; gap: 2px;" disabled title="다음 형제 요소로 이동">
            ▶ 다음
          </button>
        </div>
      </div>
      <div id="adblock-modal-info" style="margin-bottom: 12px; padding: 6px 8px; background: #09090b; border-radius: 6px; font-size: 11px; color: #a1a1aa; font-family: monospace; border: 1px solid #27272a; height: 100px; max-height: 100px; overflow-y: auto; box-sizing: border-box; transition: flex 0.15s ease; scrollbar-width: none; -ms-overflow-style: none;">
      </div>
      <div style="margin-bottom: 10px;">
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">선택자 (Selector):</label>
        <input type="text" id="adblock-modal-input" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #4ade80; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="" />
      </div>
      <div style="margin-bottom: 10px; width: 100%; max-width: 100%; box-sizing: border-box; overflow: hidden;">
        <label style="display: block; color: #a1a1aa; font-size: 11px; margin-bottom: 4px; font-weight: 500;">추천 선택자 목록 (선택 시 자동 적용):</label>
        <select id="adblock-modal-candidate-select" style="width: 100%; max-width: 100%; box-sizing: border-box; height: 38px; padding: 6px 30px 6px 10px; background-color: #09090b; color: #4ade80; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none; cursor: pointer; text-overflow: ellipsis; white-space: nowrap; overflow: hidden; display: block;">
        </select>
      </div>
      ${isCoverType ? `
      <div style="margin-bottom: 14px; display: flex; align-items: center; justify-content: space-between;">
        <label style="color: #a1a1aa; font-size: 12px; font-weight: 500;">덮을 배경 색상:</label>
        <div style="display: flex; align-items: center; gap: 8px;">
          <input type="color" id="adblock-modal-cover-color" value="#ffffff" style="width: 38px; height: 30px; padding: 1px 2px; background: #09090b; border: 1px solid #3f3f46; border-radius: 6px; cursor: pointer; vertical-align: middle;" title="색상 선택 (클릭 시 팔레트 표시)" />
          <button type="button" id="adblock-modal-eyedropper-btn" style="padding: 5px 10px; background: #27272a; color: #f4f4f5; border: 1px solid #3f3f46; border-radius: 6px; font-size: 12px; cursor: pointer; display: flex; align-items: center; gap: 4px; font-weight: 500;" title="화면에서 마우스로 색상 추출">
            💧 스포이드
          </button>
        </div>
      </div>
      ` : ''}
      ${isShortcutType ? `
      <div style="margin-bottom: 14px;">
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">할당할 단축키 (Key):</label>
        <input type="text" id="adblock-modal-shortcut-key-input" placeholder="예: a 또는 d 또는 ArrowLeft" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #cba6f7; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; font-weight: bold; outline: none;" value="" />
      </div>
      <div id="adblock-modal-code-wrapper" style="margin-bottom: 14px;">
        <label style="display: block; color: #cba6f7; font-size: 12px; margin-bottom: 4px; font-weight: 500;">실행할 JS/JSX 코드 (Function):</label>
        <textarea id="adblock-modal-code-input" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #cba6f7; border: 1px solid #cba6f7; border-radius: 6px; font-family: monospace; font-size: 11px; outline: none; height: 75px; resize: vertical;">${defaultFuncCode}</textarea>
      </div>
      <div id="adblock-modal-fn-wrapper" style="margin-bottom: 14px;">
        <label style="display: block; color: #cba6f7; font-size: 12px; margin-bottom: 4px; font-weight: 500;">WJL 함수 이름 (선택, 입력하면 위 코드 대신 실행):</label>
        <input type="text" id="adblock-modal-fn-input" list="adblock-wjl-fn-list" placeholder="예: Toast.success 또는 useDownload.download" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #cba6f7; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="" />
        <datalist id="adblock-wjl-fn-list">${listWjlFunctionNames().map((name) => `<option value="${name}"></option>`).join('')}</datalist>
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin: 8px 0 4px; font-weight: 500;">함수 인자 (선택, JSON 배열):</label>
        <input type="text" id="adblock-modal-args-input" placeholder='예: ["안녕하세요", 3]' style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #cba6f7; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none;" value="" />
      </div>
      ` : ''}
      ${isStyleType ? `
      <div style="margin-bottom: 14px;">
        <label style="display: block; color: #a1a1aa; font-size: 12px; margin-bottom: 4px; font-weight: 500;">주입할 CSS 스타일 (Style):</label>
        <textarea id="adblock-modal-style-input" placeholder="예: background: red !important; opacity: 0.5;" style="width: 100%; box-sizing: border-box; padding: 8px 10px; background: #09090b; color: #ffab40; border: 1px solid #3f3f46; border-radius: 6px; font-family: monospace; font-size: 12px; outline: none; height: 55px; resize: vertical;"></textarea>
      </div>
      ` : ''}
      ${!isAuthType ? `
      <div style="margin-top: 10px; margin-bottom: 14px;">
        <label style="display: flex; align-items: center; gap: 8px; color: #a1a1aa; font-size: 12px; cursor: pointer; user-select: none; line-height: 1.3;" title="도메인의 숫자 부분을 * 와일드카드로 저장하여 넘버링 도메인에 동시 적용">
          <input type="checkbox" id="adblock-modal-domain-wildcard" style="width: 16px; height: 16px; min-width: 16px; min-height: 16px; accent-color: #ff9800; cursor: pointer; flex-shrink: 0; margin: 0;" ${hasNumericDomain(window.location.host || window.location.hostname) ? 'checked' : ''} />
          <span style="display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; line-height: 1.3;">와일드카드 도메인 적용 <span style="color: #ffab40; font-family: monospace; font-size: 11px;">(${getWildcardDomain(window.location.host || window.location.hostname)})</span></span>
        </label>
      </div>
      ` : ''}
      <div style="display: flex; justify-content: flex-end; gap: 8px;">
        <button id="adblock-modal-cancel" style="padding: 6px 14px; background: #27272a; color: #d4d4d8; border: 1px solid #3f3f46; border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: 500; white-space: nowrap;">취소</button>
        <button id="adblock-modal-confirm" style="padding: 6px 16px; background: ${isAuthType ? '#06b6d4' : (isShortcutType ? '#cba6f7' : '#ff9800')}; color: ${isAuthType ? '#ffffff' : '#09090b'}; font-weight: 600; border: none; border-radius: 6px; font-size: 12px; cursor: pointer; white-space: nowrap;">확인 및 적용</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalContainer);

  const parentBtn = modalContainer.querySelector("#adblock-modal-parent-btn");
  const childBtn = modalContainer.querySelector("#adblock-modal-child-btn");
  const prevBtn = modalContainer.querySelector("#adblock-modal-prev-btn");
  const nextBtn = modalContainer.querySelector("#adblock-modal-next-btn");
  const maxBtn = modalContainer.querySelector("#adblock-modal-maximize");
  const togglePosBtn = modalContainer.querySelector("#adblock-modal-toggle-pos");
  const resizerLeft = modalContainer.querySelector("#adblock-modal-resizer-left");
  const inputEl = modalContainer.querySelector("#adblock-modal-input");
  const infoEl = modalContainer.querySelector("#adblock-modal-info");
  const confirmBtn = modalContainer.querySelector("#adblock-modal-confirm");
  const cancelBtn = modalContainer.querySelector("#adblock-modal-cancel");
  const closeBtn = modalContainer.querySelector("#adblock-modal-close");

  let isTopPos = false;
  let isMaximized = false;
  let resizeFromRight = false;

  function restoreModalFrame() {
    isMaximized = false;
    delete modalContainer.dataset.adblockMaximized;
    maxBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
    modalContainer.style.setProperty("height", "auto", "important");
    modalContainer.style.setProperty("display", "block", "important");
    infoEl.style.height = "100px";
    infoEl.style.maxHeight = "100px";
    infoEl.style.flex = "none";
    const snap = modalContainer.__adblockSnap;
    const pos = GM_getValue(getPlatformStorageKey("adblock_selector_modal_position"), null);
    const bottom = pos && typeof pos.bottom === "number" ? pos.bottom : 24;
    if (snap) snap.setBottomPosition(bottom, false);
  }

  function placeModalResizer(side) {
    resizeFromRight = side === "left";
    if (resizeFromRight) {
      resizerLeft.style.left = "auto";
      resizerLeft.style.right = "0px";
    } else {
      resizerLeft.style.right = "auto";
      resizerLeft.style.left = "0px";
    }
  }

  togglePosBtn.onclick = (e) => {
    e.stopPropagation();
    if (modalContainer.dataset.adblockMaximized === "1") restoreModalFrame();
    isTopPos = !isTopPos;
    const snap = modalContainer.__adblockSnap;
    if (!snap) return;
    if (isTopPos) {
      const height = modalContainer.getBoundingClientRect().height || modalContainer.offsetHeight;
      snap.setBottomPosition(window.innerHeight - height - 10, true);
      togglePosBtn.innerText = "⬇️";
    } else {
      snap.setBottomPosition(24, true);
      togglePosBtn.innerText = "⬆️";
    }
  };

  const dragHandle = modalContainer.querySelector("#adblock-modal-drag-handle");
  makeElementDraggable(modalContainer, dragHandle, "adblock_selector_modal_position", {
    defaultSide: "right",
    margin: 10,
    defaultBottom: 24,
    fitElement: true,
    skipCollision: true,
    ignoreSelector: "button, input, textarea, select, a, label",
    onExitMaximize: restoreModalFrame,
    onSideChange: placeModalResizer
  });
  const styleInput = isStyleType ? modalContainer.querySelector("#adblock-modal-style-input") : null;
  const colorInput = isCoverType ? modalContainer.querySelector("#adblock-modal-cover-color") : null;
  const eyedropperBtn = isCoverType ? modalContainer.querySelector("#adblock-modal-eyedropper-btn") : null;

  if (eyedropperBtn && colorInput) {
    eyedropperBtn.onclick = async () => {
      if (!window.EyeDropper) {
        if (typeof Toast !== "undefined" && Toast.show) {
          Toast.show("⚠️ 현재 브라우저는 스포이드(EyeDropper) API를 지원하지 않습니다.");
        } else {
          alert("현재 브라우저는 스포이드(EyeDropper) API를 지원하지 않습니다.");
        }
        return;
      }
      try {
        const eyeDropper = new EyeDropper();
        const result = await eyeDropper.open();
        if (result && result.sRGBHex) {
          colorInput.value = result.sRGBHex;
          updateLiveStylePreview();
        }
      } catch (e) {
        // ESC 등으로 취소 시 무시
      }
    };

    colorInput.oninput = () => {
      updateLiveStylePreview();
    };
  }

  if (inputEl) {
    inputEl.oninput = () => {
      const curVal = inputEl.value.trim();
      if (isShortcutType && codeInput) {
        const currentCode = codeInput.value.trim();
        if (!currentCode || currentCode.includes('document.querySelector(')) {
          codeInput.value = `document.querySelector("${curVal}").click();`;
        }
      }
      const curEl = elementStack[currentIndex];
      updateMultiOverlay(curVal, curEl);
      updateLiveStylePreview();
    };
  }

  function updateLiveStylePreview() {
    const selVal = normalizeWildcardSelector(inputEl.value.trim());
    if (!selVal || isExtendedSelector(selVal)) {
      livePreviewStyle.textContent = '';
      return;
    }
    if (isStyleType && styleInput) {
      const cssText = styleInput.value.trim();
      livePreviewStyle.textContent = cssText ? `${selVal} { ${cssText} }` : '';
    } else if (isCoverType && colorInput) {
      const coverColor = colorInput.value || '#ffffff';
      livePreviewStyle.textContent = `${selVal} { position: relative !important; overflow: hidden !important; }\n${selVal}::after { content: '' !important; position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 100% !important; background-color: ${coverColor} !important; z-index: 99999 !important; pointer-events: auto !important; }`;
    } else {
      livePreviewStyle.textContent = '';
    }
  }

  inputEl.value = initialSelector || '';

  function createTreeItem(el, indentLevel, isCurrent, type) {
    const row = document.createElement('div');
    row.className = isCurrent ? 'adblock-tree-item adblock-tree-active' : 'adblock-tree-item';
    
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    const idStr = el.id ? `#${el.id}` : '';
    const classStr = el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
    
    row.style.cssText = `
      padding: 3px 6px;
      padding-left: ${indentLevel * 12 + 6}px;
      cursor: pointer;
      border-radius: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: background 0.1s;
      margin-bottom: 2px;
      user-select: none;
      ${isCurrent ? (isAuthType ? 'background: rgba(6, 182, 212, 0.25); color: #22d3ee; font-weight: bold; border-left: 3px solid #06b6d4;' : (isShortcutType ? 'background: rgba(203, 166, 247, 0.25); color: #cba6f7; font-weight: bold; border-left: 3px solid #cba6f7;' : 'background: rgba(255, 152, 0, 0.25); color: #ffab40; font-weight: bold; border-left: 3px solid #ff9800;')) : (type === 'anc' ? 'color: #89b4fa;' : 'color: #cdd6f4;')}
    `;

    row.onmouseenter = () => {
      if (!isCurrent) row.style.background = 'rgba(255, 255, 255, 0.08)';
    };
    row.onmouseleave = () => {
      if (!isCurrent) row.style.background = 'transparent';
    };

    const icon = isCurrent ? '▶ ' : (type === 'anc' ? '▲ ' : (type === 'child' ? '└ ' : '• '));
    row.textContent = `${icon}<${tag}${idStr}${classStr}>`;
    return row;
  }

  function renderTree(curEl) {
    infoEl.innerHTML = '';
    if (!curEl) {
      infoEl.innerHTML = '<div style="color: #666; padding: 4px;">선택된 요소 없음 (수동 입력 중)</div>';
      return;
    }

    const ancestors = [];
    let parent = curEl.parentElement;
    while (parent && parent !== document.documentElement && parent !== document.body.parentNode && ancestors.length < 3) {
      ancestors.unshift(parent);
      parent = parent.parentElement;
    }

    let indent = 0;
    const frag = document.createDocumentFragment();

    ancestors.forEach((ancEl) => {
      const item = createTreeItem(ancEl, indent, false, 'anc');
      item.onclick = () => {
        let foundIdx = elementStack.indexOf(ancEl);
        if (foundIdx !== -1) {
          currentIndex = foundIdx;
        } else {
          elementStack.push(ancEl);
          currentIndex = elementStack.length - 1;
        }
        refreshUI();
      };
      frag.appendChild(item);
      indent++;
    });

    const parentEl = curEl.parentElement;
    const siblings = parentEl ? Array.from(parentEl.children) : [curEl];

    siblings.forEach((sibEl) => {
      const isCurrent = (sibEl === curEl);
      const item = createTreeItem(sibEl, indent, isCurrent, isCurrent ? 'cur' : 'sib');
      item.onclick = () => {
        if (!isCurrent) {
          elementStack[currentIndex] = sibEl;
          refreshUI();
        }
      };
      frag.appendChild(item);

      if (isCurrent && curEl.children && curEl.children.length > 0) {
        const children = Array.from(curEl.children).slice(0, 5);
        children.forEach((childEl) => {
          const childItem = createTreeItem(childEl, indent + 1, false, 'child');
          childItem.onclick = () => {
            if (currentIndex < elementStack.length - 1) {
              elementStack.splice(currentIndex + 1);
            }
            elementStack.push(childEl);
            currentIndex++;
            refreshUI();
          };
          frag.appendChild(childItem);
        });
        if (curEl.children.length > 5) {
          const moreEl = document.createElement('div');
          moreEl.style.paddingLeft = `${(indent + 1) * 12 + 6}px`;
          moreEl.style.color = '#666';
          moreEl.style.fontSize = '10px';
          moreEl.style.paddingTop = '2px';
          moreEl.textContent = `... 외 ${curEl.children.length - 5}개 자식`;
          frag.appendChild(moreEl);
        }
      }
    });

    infoEl.appendChild(frag);

    const activeItem = infoEl.querySelector('.adblock-tree-active');
    if (activeItem) {
      activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  const codeInput = isShortcutType ? modalContainer.querySelector("#adblock-modal-code-input") : null;
  if (isShortcutType && codeInput && (initialSelector || initialElement)) {
    const defaultSel = initialSelector || (initialElement ? (generateCandidateSelectors(initialElement)[0] || getUniqueSelector(initialElement)) : '');
    codeInput.value = `() => {\n  document.querySelector("${defaultSel}").click();\n}`;
  }

  function renderCandidateSelect(targetElement) {
    const selectEl = modalContainer.querySelector("#adblock-modal-candidate-select");
    if (!selectEl) return;
    selectEl.innerHTML = "";

    if (!targetElement) {
      const opt = document.createElement("option");
      opt.textContent = "선택된 요소 없음";
      opt.disabled = true;
      selectEl.appendChild(opt);
      return;
    }

    const candidateList = generateCandidateSelectors(targetElement);
    if (candidateList.length === 0) {
      const opt = document.createElement("option");
      opt.textContent = "추천 선택자 없음";
      opt.disabled = true;
      selectEl.appendChild(opt);
      return;
    }

    const curInputValue = inputEl ? inputEl.value.trim() : '';

    candidateList.forEach(sel => {
      const opt = document.createElement("option");
      opt.value = sel;
      opt.textContent = sel.length > 70 ? sel.substring(0, 67) + "..." : sel;
      opt.style.cssText = "background-color: #09090b; color: #4ade80;";
      if (sel === curInputValue) {
        opt.selected = true;
      }
      selectEl.appendChild(opt);
    });

    selectEl.onchange = () => {
      const chosenVal = selectEl.value;
      if (chosenVal && inputEl) {
        inputEl.value = chosenVal;
        if (isShortcutType && codeInput) {
          codeInput.value = `document.querySelector("${chosenVal}").click();`;
        }
        const curEl = elementStack[currentIndex];
        updateMultiOverlay(chosenVal, curEl);
        updateLiveStylePreview();
        Toast.show(`선택자 적용: ${chosenVal}`);
      }
    };
  }

  function refreshUI() {
    const curEl = elementStack[currentIndex];
    if (curEl) {
      const candidateList = generateCandidateSelectors(curEl);
      const bestSel = candidateList.length > 0 ? candidateList[0] : getUniqueSelector(curEl);
      if (inputEl) inputEl.value = bestSel;

      if (isShortcutType && codeInput) {
        const currentCode = codeInput.value.trim();
        if (!currentCode || currentCode.includes('document.querySelector(')) {
          codeInput.value = `document.querySelector("${bestSel}").click();`;
        }
      }

      renderTree(curEl);
      renderCandidateSelect(curEl);
      updateMultiOverlay(bestSel, curEl);

      const canGoParent = curEl.parentElement && curEl.parentElement !== document.documentElement && curEl.parentElement !== document.body.parentNode;
      parentBtn.disabled = !canGoParent;
      parentBtn.style.opacity = canGoParent ? '1' : '0.4';
      parentBtn.style.cursor = canGoParent ? 'pointer' : 'not-allowed';

      const canGoPrev = !!curEl.previousElementSibling;
      prevBtn.disabled = !canGoPrev;
      prevBtn.style.opacity = canGoPrev ? '1' : '0.4';
      prevBtn.style.cursor = canGoPrev ? 'pointer' : 'not-allowed';

      const canGoNext = !!curEl.nextElementSibling;
      nextBtn.disabled = !canGoNext;
      nextBtn.style.opacity = canGoNext ? '1' : '0.4';
      nextBtn.style.cursor = canGoNext ? 'pointer' : 'not-allowed';
    } else {
      renderTree(null);
      parentBtn.disabled = true;
      parentBtn.style.opacity = '0.4';
      parentBtn.style.cursor = 'not-allowed';

      prevBtn.disabled = true;
      prevBtn.style.opacity = '0.4';
      prevBtn.style.cursor = 'not-allowed';

      nextBtn.disabled = true;
      nextBtn.style.opacity = '0.4';
      nextBtn.style.cursor = 'not-allowed';
    }

    const canGoChild = currentIndex > 0;
    childBtn.disabled = !canGoChild;
    childBtn.style.opacity = canGoChild ? '1' : '0.4';
    childBtn.style.cursor = canGoChild ? 'pointer' : 'not-allowed';
  }

  refreshUI();

  parentBtn.onclick = () => {
    const curEl = elementStack[currentIndex];
    if (!curEl) return;

    if (currentIndex === elementStack.length - 1) {
      const parent = curEl.parentElement;
      if (parent && parent !== document.documentElement && parent !== document.body.parentNode) {
        elementStack.push(parent);
        currentIndex++;
      }
    } else {
      currentIndex++;
    }
    refreshUI();
  };

  childBtn.onclick = () => {
    if (currentIndex > 0) {
      currentIndex--;
      refreshUI();
    }
  };

  prevBtn.onclick = () => {
    const curEl = elementStack[currentIndex];
    if (curEl && curEl.previousElementSibling) {
      elementStack[currentIndex] = curEl.previousElementSibling;
      refreshUI();
    }
  };

  nextBtn.onclick = () => {
    const curEl = elementStack[currentIndex];
    if (curEl && curEl.nextElementSibling) {
      elementStack[currentIndex] = curEl.nextElementSibling;
      refreshUI();
    }
  };

  maxBtn.onclick = () => {
    isMaximized = !isMaximized;
    if (isMaximized) {
      modalContainer.dataset.adblockMaximized = "1";
      maxBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="9" width="12" height="12" rx="1.5"/><path d="M9 9V4.5A1.5 1.5 0 0 1 10.5 3H19.5A1.5 1.5 0 0 1 21 4.5V13.5A1.5 1.5 0 0 1 19.5 15H15"/></svg>';
      modalContainer.style.setProperty("top", "24px", "important");
      modalContainer.style.setProperty("bottom", "24px", "important");
      modalContainer.style.setProperty("height", "calc(100vh - 48px)", "important");
      modalContainer.style.setProperty("display", "flex", "important");
      modalContainer.style.setProperty("flex-direction", "column", "important");

      infoEl.style.height = "auto";
      infoEl.style.maxHeight = "none";
      infoEl.style.flex = "1";
    } else {
      restoreModalFrame();
    }
  };

  let isResizing = false;
  let startX = 0;
  let startWidth = 0;

  resizerLeft.onmousedown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    isResizing = true;
    startX = e.clientX;
    startWidth = modalContainer.offsetWidth;

    document.addEventListener("mousemove", onMouseMoveResizer);
    document.addEventListener("mouseup", onMouseUpResizer);
  };

  function onMouseMoveResizer(e) {
    if (!isResizing) return;
    const dx = resizeFromRight ? (e.clientX - startX) : (startX - e.clientX);
    const newWidth = Math.max(320, Math.min(window.innerWidth - 32, startWidth + dx));
    modalContainer.style.width = newWidth + "px";
  }

  function onMouseUpResizer() {
    isResizing = false;
    document.removeEventListener("mousemove", onMouseMoveResizer);
    document.removeEventListener("mouseup", onMouseUpResizer);
  }

  inputEl.oninput = () => {
    const curEl = elementStack[currentIndex];
    updateMultiOverlay(inputEl.value, curEl);
    updateLiveStylePreview();
  };

  if (styleInput) {
    styleInput.oninput = () => {
      updateLiveStylePreview();
    };
  }

  let isConfirmed = false;
  const closeModal = () => {
    onMouseUpResizer();
    modalContainer.remove();
    if (highlightContainer) {
      highlightContainer.remove();
    }
    if (livePreviewStyle) {
      livePreviewStyle.remove();
    }
    document.removeEventListener("keydown", onModalKeyDown);
    if (!isConfirmed && onCancel) {
      onCancel();
    }
  };

  const onModalKeyDown = (e) => {
    if (e.key === "Escape") {
      closeModal();
    }
  };
  document.addEventListener("keydown", onModalKeyDown);

  confirmBtn.onclick = () => {
    const val = inputEl ? normalizeWildcardSelector(inputEl.value.trim()) : '';
    const styleVal = isStyleType && styleInput ? styleInput.value.trim() : '';
    const shortcutKeyInput = isShortcutType ? modalContainer.querySelector("#adblock-modal-shortcut-key-input") : null;
    const shortcutKeyVal = shortcutKeyInput ? shortcutKeyInput.value.trim() : '';
    const codeInput = isShortcutType ? modalContainer.querySelector("#adblock-modal-code-input") : null;
    const codeVal = isShortcutType && codeInput ? codeInput.value.trim() : '';
    const fnInput = isShortcutType ? modalContainer.querySelector("#adblock-modal-fn-input") : null;
    const fnVal = fnInput ? fnInput.value.trim() : '';
    const argsInput = isShortcutType ? modalContainer.querySelector("#adblock-modal-args-input") : null;
    const argsRaw = argsInput ? argsInput.value.trim() : '';
    const wildcardCheckbox = modalContainer.querySelector("#adblock-modal-domain-wildcard");
    const useWildcard = wildcardCheckbox ? wildcardCheckbox.checked : false;

    let argsVal = [];
    if (isShortcutType && argsRaw) {
      try {
        const parsedArgs = JSON.parse(argsRaw);
        argsVal = Array.isArray(parsedArgs) ? parsedArgs : [parsedArgs];
      } catch (err) {
        alert("함수 인자는 JSON 배열 형식이어야 합니다. 예: [\"안녕하세요\", 3]");
        return;
      }
    }

    if (isShortcutType) {
      if (!shortcutKeyVal || (!codeVal && !fnVal)) {
        alert("할당할 단축키 키와 실행할 JS/JSX 코드 또는 WJL 함수 이름은 필수 입력 항목입니다.");
        return;
      }
    }

    isConfirmed = true;
    closeModal();
    if ((val || (isShortcutType && (codeVal || fnVal))) && onConfirm) {
      if (isAuthType) {
        onConfirm({ selector: val });
      } else if (isStyleType) {
        onConfirm({ selector: val, style: styleVal, useWildcardDomain: useWildcard });
      } else if (isShortcutType) {
        const matchSel = codeVal.match(/document\.querySelector\((['"])(.*?)\1\)/);
        const extractedSel = matchSel ? matchSel[2] : val;
        // WJL 함수 이름이 있으면 그 함수를 실행하고, 없으면 코드를 실행한다
        onConfirm({ selector: extractedSel, key: shortcutKeyVal, isFunc: true, code: fnVal ? '' : codeVal, fn: fnVal, args: argsVal, useWildcardDomain: useWildcard });
      } else if (isCoverType) {
        const coverColor = colorInput ? colorInput.value : '#ffffff';
        onConfirm({ selector: val, color: coverColor, useWildcardDomain: useWildcard });
      } else {
        onConfirm({ selector: val, useWildcardDomain: useWildcard });
      }
    }
  };

  cancelBtn.onclick = () => closeModal();
  closeBtn.onclick = () => closeModal();
}

async function main() {
  if (window.top !== window.self) return;

  const currentHost = window.location.host || window.location.hostname;
  let rulesArray = GM_getValue("cachedRules", []);

  const gistConfig = getGistConfig();

  if (gistConfig.gistId && gistConfig.token) {
    try {
      const blackListGist = useGist(
        gistConfig.gistId, 
        gistConfig.token,
        gistConfig.blackListFileName || "ad_selector_blacklist.json",
      );
      
      const blackList = await blackListGist.get() || [];
      GM_setValue("cachedBlackList", blackList);

      if (blackList.includes(window.location.origin)) {
        applyAdblockRules([]);
        
        // 하루 동안 미노출 캐시 만료 검사
        const hideUntil = GM_getValue("hideReleaseUntil_" + window.location.origin, 0);
        if (Date.now() < hideUntil) {
          return;
        }

        makeButtonGroups({
          handleBlacklistClick: handleBlacklistReleaseClick,
          handleHideReleaseClick: handleHideReleaseForADay,
          handleGistConfigClick: () => showGistConfigModal(),
          isBlacklisted: true
        });
        return;
      }
    } catch (e) {
      console.error("[Dynamic Ad Blocker] 블랙리스트 로드 실패:", e);
    }
  }

  // 로그인 설정 Gist 로드 (Single Source of Truth: 원격 데이터를 우선으로 로컬 캐시를 덮어씀)
  if (gistConfig.gistId && gistConfig.token) {
    try {
      const authGist = useGist(
        gistConfig.gistId,
        gistConfig.token,
        gistConfig.authFileName || "ad_selector_auth.json"
      );
      const freshAuthConfigs = await authGist.get();
      if (freshAuthConfigs && typeof freshAuthConfigs === "object" && !Array.isArray(freshAuthConfigs)) {
        await setAuthConfigs(freshAuthConfigs, false);
        if (typeof initAutoLoginEngine === "function") {
          initAutoLoginEngine();
        }
      }
    } catch (e) {
      console.warn("[Dynamic Ad Blocker] 로그인 설정 Gist 로드 실패 (파일이 아직 없거나 통신 오류):", e.message || e);
    }
  }

  let freshRulesArray = [];
  if (gistConfig.gistId && gistConfig.token) {
    try {
      const { get } = useGist(
        gistConfig.gistId,
        gistConfig.token,
        gistConfig.fileName || "ad_selector_list.json",
      );
      freshRulesArray = (await get()) || [];
    } catch (e) {
      console.error("[Dynamic Ad Blocker] Gist 룰 로드 실패:", e);
    }
  }
function deduplicateShortcutList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  list.forEach(item => {
    if (!item) return;
    const textKey = typeof item === 'string' ? item.trim() : `${item.key}_${item.target}`;
    if (textKey && !seen.has(textKey)) {
      seen.add(textKey);
      result.push(item);
    }
  });
  return result;
}

  // Gist 룰을 정상적으로 불러온 경우 Gist 원격 데이터(Single Source of Truth)를 최우선으로 반영하여
  // 타 기기나 Gist에서 삭제한 선택자가 이전 로컬 캐시와 병합되어 다시 부활하는 현상을 방지
  if (freshRulesArray && freshRulesArray.length > 0) {
    const ruleMap = new Map();
    freshRulesArray.forEach(r => {
      if (r && r.host) {
        r.selectorList = deduplicateRuleList(r.selectorList);
        r.displayNoneSelectorList = deduplicateRuleList(r.displayNoneSelectorList);
        r.customStyleList = deduplicateRuleList(r.customStyleList);
        r.shortcuts = deduplicateShortcutList(r.shortcuts);
        r.actionList = deduplicateActionList(r.actionList);
        ruleMap.set(r.host, r);
      }
    });
    rulesArray = Array.from(ruleMap.values());
    GM_setValue("cachedRules", rulesArray);

    try {
      const currentBlurState = isImageBlurEnabled();
      applyImageBlurStyle(currentBlurState);
      updateImageBlurButtonUI(currentBlurState);
      if (typeof refreshAdblockMenuCommands === 'function') refreshAdblockMenuCommands();
    } catch (e) {}
  } else {
    // Gist 로드 실패 시 또는 미설정 시 기존 로컬 캐시 활용
    const localCachedRules = GM_getValue("cachedRules", []);
    const ruleMap = new Map();
    localCachedRules.forEach(r => {
      if (r && r.host) {
        r.selectorList = deduplicateRuleList(r.selectorList);
        r.displayNoneSelectorList = deduplicateRuleList(r.displayNoneSelectorList);
        r.customStyleList = deduplicateRuleList(r.customStyleList);
        r.shortcuts = deduplicateShortcutList(r.shortcuts);
        r.actionList = deduplicateActionList(r.actionList);
        ruleMap.set(r.host, r);
      }
    });
    rulesArray = Array.from(ruleMap.values());
    GM_setValue("cachedRules", rulesArray);
  }

  const KOR_ENG_MAP = {
    'q': 'ㅂ', 'w': 'ㅈ', 'e': 'ㄷ', 'r': 'ㄱ', 't': 'ㅅ', 'y': 'ㅛ', 'u': 'ㅕ', 'i': 'ㅑ', 'o': 'ㅐ', 'p': 'ㅔ',
    'a': 'ㅁ', 's': 'ㄴ', 'd': 'ㅇ', 'f': 'ㄹ', 'g': 'ㅎ', 'h': 'ㅗ', 'j': 'ㅓ', 'k': 'ㅏ', 'l': 'ㅣ',
    'z': 'ㅋ', 'x': 'ㅌ', 'c': 'ㅊ', 'v': 'ㅍ', 'b': 'ㅠ', 'n': 'ㅜ', 'm': 'ㅡ',
    'Q': 'ㅃ', 'W': 'ㅉ', 'E': 'ㄸ', 'R': 'ㄲ', 'T': 'ㅆ', 'O': 'ㅖ', 'P': 'ㅖ',
  };

  const ENG_KOR_MAP = {};
  Object.keys(KOR_ENG_MAP).forEach(eng => {
    ENG_KOR_MAP[KOR_ENG_MAP[eng]] = eng.toLowerCase();
  });

  function getKorEngPair(char) {
    if (!char) return [char];
    const lower = char.toLowerCase();
    if (KOR_ENG_MAP[lower]) {
      return Array.from(new Set([char, KOR_ENG_MAP[lower]]));
    }
    if (ENG_KOR_MAP[char]) {
      return Array.from(new Set([char, ENG_KOR_MAP[char]]));
    }
    return [char];
  }

  function parseAndExpandShortcutKeys(keyInput) {
    let rawItems = [];
    if (Array.isArray(keyInput)) {
      rawItems = keyInput.map(k => String(k).trim()).filter(Boolean);
    } else if (typeof keyInput === 'string') {
      let str = keyInput.trim();
      const regex = /([a-zA-Z0-9+_]+)?\(([^)]+)\)/g;
      let match;
      let expandedStrs = [str];

      while ((match = regex.exec(str)) !== null) {
        const fullMatch = match[0];
        const prefix = match[1] || '';
        const innerKeys = match[2].split(',').map(k => k.trim()).filter(Boolean);
        const replacedParts = innerKeys.map(k => `${prefix}${k}`);
        
        const newExpanded = [];
        expandedStrs.forEach(s => {
          if (s.includes(fullMatch)) {
            replacedParts.forEach(rp => {
              newExpanded.push(s.replace(fullMatch, rp));
            });
          } else {
            newExpanded.push(s);
          }
        });
        expandedStrs = newExpanded;
      }

      rawItems = [];
      expandedStrs.forEach(s => {
        s.split(',').forEach(item => {
          const trimmed = item.trim();
          if (trimmed) rawItems.push(trimmed);
        });
      });
    }

    const resultList = [];
    const addedKeys = new Set();

    rawItems.forEach(item => {
      const parts = item.split('+').map(p => p.trim()).filter(Boolean);
      if (parts.length === 0) return;

      if (parts.length === 1) {
        const singleKey = parts[0];
        const pairs = getKorEngPair(singleKey);
        pairs.forEach(pk => {
          if (!addedKeys.has(pk)) {
            addedKeys.add(pk);
            resultList.push({ isCombo: false, keys: [pk], raw: pk });
          }
        });
      } else {
        const modifiers = parts.slice(0, -1);
        const lastKey = parts[parts.length - 1];
        const pairs = getKorEngPair(lastKey);

        pairs.forEach(pk => {
          const comboList = [...modifiers, pk];
          const comboKeyStr = comboList.join('+').toLowerCase();
          if (!addedKeys.has(comboKeyStr)) {
            addedKeys.add(comboKeyStr);
            resultList.push({ isCombo: true, keys: comboList, raw: comboKeyStr });
          }
        });
      }
    });

    return resultList;
  }

  let activeShortcutCleanups = [];

  function initSiteShortcuts(activeRules = rulesArray) {
    activeShortcutCleanups.forEach(cleanup => {
      try { cleanup(); } catch (e) {}
    });
    activeShortcutCleanups = [];

    const matchedShortcuts = [];
    activeRules.forEach(r => {
      if (!r || !r.host) return;
      const ruleHost = (r.host || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
      if (isMatch(ruleHost, currentHost) && Array.isArray(r.shortcuts)) {
        matchedShortcuts.push(...r.shortcuts);
      }
    });

    const cleanShortcuts = deduplicateShortcutList(matchedShortcuts);
    if (cleanShortcuts.length > 0) {
      console.log(`[Dynamic Ad Blocker] 매칭된 단축키 ${cleanShortcuts.length}개 바인딩 완료:`, cleanShortcuts);
    }

    cleanShortcuts.forEach(sc => {
      if (!sc) return;
      const keyVal = typeof sc === 'string' ? sc : sc.key;
      const targetVal = typeof sc === 'object' ? sc.target : '';
      // 요소 없이 코드(WJL 함수 등)만 실행하는 단축키도 허용한다
      const runsCodeOnly = typeof sc === 'object' && !!(sc.isFunc || sc.code || sc.fn);
      if (!keyVal || (!targetVal && !runsCodeOnly)) return;

      const expandedItems = parseAndExpandShortcutKeys(keyVal);
      if (expandedItems.length === 0) return;

      const handleShortcutAction = (e) => {
        const activeEl = document.activeElement;
        if (activeEl) {
          const tag = activeEl.tagName ? activeEl.tagName.toUpperCase() : '';
          if (tag === 'INPUT' || tag === 'TEXTAREA' || activeEl.isContentEditable) {
            return;
          }
        }

        try {
          if (sc.isFunc || sc.code) {
            console.log(`[Dynamic Ad Blocker] 단축키 JS/JSX 코드 실행 ('${keyVal}'):`, sc.code);
          } else {
            console.log(`[Dynamic Ad Blocker] 단축키 트리거 ('${keyVal}') -> 클릭:`, targetVal);
          }
          Promise.resolve(runShortcutAction(sc, e, targetVal)).catch((err) => {
            console.error(`[Dynamic Ad Blocker] 단축키 실행 에러:`, err);
          });
        } catch (err) {
          console.error(`[Dynamic Ad Blocker] 단축키 실행 에러:`, err);
        }
      };

      // 1. useKeyPress / useKeysPress 등록
      expandedItems.forEach(item => {
        if (!item.isCombo) {
          const singleKey = item.keys[0];
          if (typeof useKeyPress === 'function') {
            const unbind = useKeyPress(singleKey, handleShortcutAction);
            if (typeof unbind === 'function') activeShortcutCleanups.push(unbind);
          }
        } else {
          const normalizedKeys = item.keys.map(k => {
            const lk = k.toLowerCase();
            if (lk === 'ctrl' || lk === 'control') return 'Control';
            if (lk === 'shift') return 'Shift';
            if (lk === 'alt') return 'Alt';
            if (lk === 'meta' || lk === 'cmd') return 'Meta';
            return k;
          });

          if (typeof useKeysPress === 'function') {
            const unbind = useKeysPress(normalizedKeys, handleShortcutAction);
            if (typeof unbind === 'function') activeShortcutCleanups.push(unbind);
          } else if (typeof useKeyPress === 'function') {
            const unbind = useKeyPress(item.keys[item.keys.length - 1], handleShortcutAction);
            if (typeof unbind === 'function') activeShortcutCleanups.push(unbind);
          }
        }
      });

      // 2. 캡처링 전역 keydown 이벤트 리스너 (이벤트 씹힘/충돌 방지 백업)
      const directKeyHandler = (e) => {
        if (!e || !e.key) return;

        const activeEl = document.activeElement;
        if (activeEl) {
          const tag = activeEl.tagName ? activeEl.tagName.toUpperCase() : '';
          if (tag === 'INPUT' || tag === 'TEXTAREA' || activeEl.isContentEditable) {
            return;
          }
        }

        const isMatched = expandedItems.some(item => {
          const targetKey = item.keys[item.keys.length - 1].toLowerCase();
          const currentKey = e.key.toLowerCase();
          if (targetKey !== currentKey) return false;

          if (!item.isCombo) {
            return !e.ctrlKey && !e.altKey && !e.metaKey;
          } else {
            const mods = item.keys.slice(0, -1).map(m => m.toLowerCase());
            const needCtrl = mods.includes('ctrl') || mods.includes('control');
            const needShift = mods.includes('shift');
            const needAlt = mods.includes('alt');
            const needMeta = mods.includes('meta') || mods.includes('cmd');

            return (
              (needCtrl === !!e.ctrlKey) &&
              (needShift === !!e.shiftKey) &&
              (needAlt === !!e.altKey) &&
              (needMeta === !!e.metaKey)
            );
          }
        });

        if (!isMatched) return;

        try {
          if (sc.isFunc || sc.code) {
            console.log(`[Dynamic Ad Blocker] keydown JS/JSX 코드 실행 ('${e.key}'):`, sc.code);
          } else {
            console.log(`[Dynamic Ad Blocker] keydown 트리거 ('${e.key}') -> 클릭:`, targetVal);
          }
          e.preventDefault();
          e.stopPropagation();
          Promise.resolve(runShortcutAction(sc, e, targetVal)).catch(() => {});
        } catch (err) {}
      };

      window.addEventListener('keydown', directKeyHandler, true);
      activeShortcutCleanups.push(() => {
        window.removeEventListener('keydown', directKeyHandler, true);
      });
    });

    startActionEngine(activeRules, bindShortcutKeys);
  }

  function bindShortcutKeys(keyVal, handler) {
    const expandedItems = parseAndExpandShortcutKeys(keyVal);
    const cleanups = [];
    if (!keyVal || expandedItems.length === 0 || typeof handler !== 'function') {
      return function () {};
    }

    const isTypingTarget = () => {
      const activeEl = document.activeElement;
      if (!activeEl) return false;
      const tag = activeEl.tagName ? activeEl.tagName.toUpperCase() : '';
      return tag === 'INPUT' || tag === 'TEXTAREA' || !!activeEl.isContentEditable;
    };

    expandedItems.forEach((item) => {
      const invoke = (e) => {
        if (isTypingTarget()) return;
        handler(e);
      };
      if (!item.isCombo) {
        if (typeof useKeyPress === 'function') {
          const unbind = useKeyPress(item.keys[0], invoke);
          if (typeof unbind === 'function') cleanups.push(unbind);
        }
      } else {
        const normalizedKeys = item.keys.map((k) => {
          const lk = k.toLowerCase();
          if (lk === 'ctrl' || lk === 'control') return 'Control';
          if (lk === 'shift') return 'Shift';
          if (lk === 'alt') return 'Alt';
          if (lk === 'meta' || lk === 'cmd') return 'Meta';
          return k;
        });
        if (typeof useKeysPress === 'function') {
          const unbind = useKeysPress(normalizedKeys, invoke);
          if (typeof unbind === 'function') cleanups.push(unbind);
        } else if (typeof useKeyPress === 'function') {
          const unbind = useKeyPress(item.keys[item.keys.length - 1], invoke);
          if (typeof unbind === 'function') cleanups.push(unbind);
        }
      }
    });

    const directKeyHandler = (e) => {
      if (!e || !e.key || isTypingTarget()) return;
      const isMatched = expandedItems.some((item) => {
        const targetKey = item.keys[item.keys.length - 1].toLowerCase();
        const currentKey = String(e.key).toLowerCase();
        if (targetKey !== currentKey) return false;
        if (!item.isCombo) return !e.ctrlKey && !e.altKey && !e.metaKey;
        const mods = item.keys.slice(0, -1).map((m) => m.toLowerCase());
        const needCtrl = mods.includes('ctrl') || mods.includes('control');
        const needShift = mods.includes('shift');
        const needAlt = mods.includes('alt');
        const needMeta = mods.includes('meta') || mods.includes('cmd');
        return (needCtrl === !!e.ctrlKey) && (needShift === !!e.shiftKey) && (needAlt === !!e.altKey) && (needMeta === !!e.metaKey);
      });
      if (!isMatched) return;
      e.preventDefault();
      e.stopPropagation();
      handler(e);
    };
    window.addEventListener('keydown', directKeyHandler, true);
    cleanups.push(() => window.removeEventListener('keydown', directKeyHandler, true));

    return function cleanupShortcutKeys() {
      cleanups.forEach((fn) => { try { fn(); } catch (err) {} });
    };
  }

  initSiteShortcuts(rulesArray);

  function checkAndApply(propsRulesArray) {
    const activeRules = propsRulesArray || rulesArray;
    let matched = false;

    let combinedCover = [];
    let combinedHide = [];
    let combinedStyle = [];
    let combinedSelectValues = [];
    let combinedActions = 0;

    for (const rule of activeRules) {
      const ruleHost = rule.host.replace(/^https?:\/\//, "").replace(/\/$/, "");

      if (isMatch(ruleHost, currentHost)) {
        matched = true;
        if (rule.selectorList) combinedCover.push(...rule.selectorList);
        if (rule.displayNoneSelectorList) combinedHide.push(...rule.displayNoneSelectorList);
        if (rule.customStyleList) combinedStyle.push(...rule.customStyleList);
        if (rule.selectValueList) combinedSelectValues.push(...rule.selectValueList);
        if (Array.isArray(rule.actionList)) combinedActions += rule.actionList.length;
      }
    }

    initSiteShortcuts(activeRules);

    if (matched) {
      applyAdblockRules(combinedCover, combinedHide, combinedStyle);
    } else if (adblockStyleElement) {
      applyAdblockRules([], []);
    }
    applySelectValueRules(combinedSelectValues);
  }



  function handleSelectorAdd(finalSelector, type = 'cover', targetElement = null) {
    showSelectorModal({
      initialElement: targetElement,
      initialSelector: finalSelector,
      type: type,
      onConfirm: (result) => {
        // 선택 대상 요소가 지정되어 있으면 즉시 물리적으로 제거/숨김 처리
        if (targetElement && targetElement.style) {
          try {
            if (type === 'displayNone') {
              targetElement.style.setProperty("display", "none", "important");
              targetElement.style.setProperty("visibility", "hidden", "important");
              targetElement.style.setProperty("height", "0", "important");
            } else if (type === 'cover') {
              targetElement.style.setProperty("position", "relative", "important");
              targetElement.style.setProperty("overflow", "hidden", "important");
              targetElement.style.setProperty("background-color", colorStr, "important");
              targetElement.style.setProperty("color", "transparent", "important");
            }
          } catch (e) {}
        }

        const selectorStr = typeof result === 'object' ? result.selector : result;
        const styleStr = typeof result === 'object' ? result.style : '';
        const colorStr = typeof result === 'object' && result.color ? result.color : '#ffffff';
        const useWildcardDomain = typeof result === 'object' && result.useWildcardDomain;

        const targetHost = useWildcardDomain
          ? getWildcardDomain(window.location.origin)
          : window.location.origin;

        const hostKey = window.location.host || window.location.hostname;
        let currentPageRules = rulesArray.find((v) =>
          isMatch(v.host.replace(/^https?:\/\//, "").replace(/\/$/, ""), hostKey),
        );

        if (useWildcardDomain) {
          const wildcardMatch = rulesArray.find((v) =>
            v.host === targetHost || isMatch(v.host.replace(/^https?:\/\//, "").replace(/\/$/, ""), hostKey)
          );
          if (wildcardMatch) {
            currentPageRules = wildcardMatch;
            currentPageRules.host = targetHost;
          }
        }

        const newItem = {
          selector: selectorStr,
          style: styleStr,
          createdAt: Date.now()
        };
        if (type === 'cover') {
          newItem.color = colorStr;
        }

        if (!currentPageRules) {
          currentPageRules = {
            host: targetHost,
            selectorList: [],
            displayNoneSelectorList: [],
            customStyleList: [],
            blockedUrlPatterns: [],
          };
          rulesArray.push(currentPageRules);
        } else if (useWildcardDomain) {
          currentPageRules.host = targetHost;
        }

        if (type === 'displayNone') {
          if (!currentPageRules.displayNoneSelectorList) currentPageRules.displayNoneSelectorList = [];
          currentPageRules.displayNoneSelectorList.push(newItem);
          currentPageRules.displayNoneSelectorList = deduplicateRuleList(currentPageRules.displayNoneSelectorList);
        } else if (type === 'style') {
          if (!currentPageRules.customStyleList) currentPageRules.customStyleList = [];
          currentPageRules.customStyleList.push(newItem);
          currentPageRules.customStyleList = deduplicateRuleList(currentPageRules.customStyleList);
        } else {
          if (!currentPageRules.selectorList) currentPageRules.selectorList = [];
          currentPageRules.selectorList.push(newItem);
          currentPageRules.selectorList = deduplicateRuleList(currentPageRules.selectorList);
        }

        const gistConfig = getGistConfig();
        if (!gistConfig.gistId || !gistConfig.token) {
          Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
          showGistConfigModal();
          return;
        }

        const { set } = useGist(
          gistConfig.gistId,
          gistConfig.token,
          gistConfig.fileName || "ad_selector_list.json"
        );

        set(rulesArray);
        GM_setValue("cachedRules", rulesArray);
        checkAndApply(rulesArray);
        Toast.show(`규칙이 추가되었습니다: ${selectorStr}`);
      }
    });
  }

  function handleSelectValueClick() {
    startElementPicker((sel, el) => {
      const selectEl = el && el.tagName === "SELECT" ? el : (el && el.closest ? el.closest("select") : null);
      if (!selectEl) {
        Toast.show("select 요소를 선택해주세요.");
        return;
      }
      showSelectValueDialog(selectEl, (result) => {
        const targetHost = window.location.origin;
        const hostKey = window.location.host || window.location.hostname;
        let currentPageRules = rulesArray.find((v) =>
          isMatch(v.host.replace(/^https?:\/\//, "").replace(/\/$/, ""), hostKey),
        );

        if (!currentPageRules) {
          currentPageRules = {
            host: targetHost,
            selectorList: [],
            displayNoneSelectorList: [],
            customStyleList: [],
            blockedUrlPatterns: [],
            selectValueList: [],
          };
          rulesArray.push(currentPageRules);
        }

        if (!currentPageRules.selectValueList) currentPageRules.selectValueList = [];
        currentPageRules.selectValueList = currentPageRules.selectValueList.filter((item) => (item && item.selector) !== result.selector);
        currentPageRules.selectValueList.push({
          selector: result.selector,
          value: result.value,
          optionLabel: result.optionLabel,
          createdAt: Date.now()
        });

        const gistConfig = getGistConfig();
        if (!gistConfig.gistId || !gistConfig.token) {
          Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
          showGistConfigModal();
          return;
        }

        const { set } = useGist(
          gistConfig.gistId,
          gistConfig.token,
          gistConfig.fileName || "ad_selector_list.json"
        );

        set(rulesArray);
        GM_setValue("cachedRules", rulesArray);
        checkAndApply(rulesArray);
        Toast.show(`값선택이 적용되었습니다: ${result.optionLabel}`);
      });
    }, { toast: "값을 바꿀 select를 클릭하세요. (취소: ESC)" });
  }

  async function handleManualClick() {
    let clipboardText = "";
    try {
      clipboardText = await navigator.clipboard.readText();
    } catch (e) {
      console.warn("[Dynamic Ad Blocker] 클립보드 접근 실패:", e);
    }
    const isHide = confirm("영역 제거(display:none) 방식을 사용하시겠습니까?\n\n[확인] -> 영역 제거 (display:none)\n[취소] -> 색상 덮기");
    let targetEl = null;
    if (clipboardText) {
      try { targetEl = document.querySelector(clipboardText); } catch (e) {}
    }
    handleSelectorAdd(clipboardText, isHide ? 'displayNone' : 'cover', targetEl);
  }

  function handlePickerCoverClick() {
    startElementPicker((sel, el) => handleSelectorAdd(sel, 'cover', el));
  }

  function handlePickerHideClick() {
    startElementPicker((sel, el) => handleSelectorAdd(sel, 'displayNone', el));
  }

  window.__adblock_toggleBlacklist = () => {
    const isCurBlacklisted = typeof checkIsBlacklisted === 'function' ? checkIsBlacklisted() : false;
    if (isCurBlacklisted) {
      handleBlacklistReleaseClick();
    } else {
      handleBlacklistClick();
    }
  };

  function handleHideReleaseForADay() {
    const expireTime = Date.now() + 24 * 60 * 60 * 1000;
    GM_setValue("hideReleaseUntil_" + window.location.origin, expireTime);
    
    const uiGroup = document.getElementById("adblock-ui-group");
    if (uiGroup) {
      uiGroup.remove();
    }
    Toast.show('해당 사이트의 해제 버튼이 하루 동안 미노출됩니다.');
  }

  async function handleUrlBlockClick() {
    startElementPicker(async (selectedSelector) => {
      const selectedElement = document.querySelector(selectedSelector);
      if (!selectedElement) {
        Toast.show('요소를 찾지 못했습니다.');
        return;
      }
      
      const detectedUrls = extractAllResourceUrls(selectedElement);
      const suggestedPatterns = detectedUrls.map(buildUrlPattern).filter(Boolean);
      const uniquePatterns = Array.from(new Set(suggestedPatterns));

      let promptMessage = "차단할 광고 URL 패턴을 입력해주세요. (예: *://*.adserver.com/*)";
      let defaultPattern = "";

      if (uniquePatterns.length > 0) {
        defaultPattern = uniquePatterns[0];
        promptMessage = "클릭한 영역에서 검출된 광고 도메인 목록입니다:\n" +
          uniquePatterns.map((p, idx) => `${idx + 1}. ${p}`).join('\n') +
          "\n\n차단할 광고 URL 패턴(들)을 입력해주세요. 쉼표(,)로 구분하여 여러 개를 추가할 수 있습니다. (예: 1, 2 또는 1, *://custom.com/*)";
      } else {
        Toast.show('차단 가능한 URL 주소를 추출하지 못했습니다. 수동 입력을 진행합니다.');
      }
      
      const userInput = prompt(promptMessage, defaultPattern);

      if (!userInput) return;

      const tokens = userInput.split(',').map(s => s.trim()).filter(Boolean);
      const addedPatterns = [];

      const now = Date.now();
      tokens.forEach(token => {
        const num = parseInt(token, 10);
        let pat = token;
        if (!isNaN(num) && num > 0 && num <= uniquePatterns.length) {
          pat = uniquePatterns[num - 1];
        }
        addedPatterns.push({ pattern: pat, createdAt: now });
      });

      if (addedPatterns.length === 0) return;

      const hostKey = window.location.host || window.location.hostname;
      let currentPageRules = rulesArray.find((v) =>
        isMatch(v.host.replace(/^https?:\/\//, ""), hostKey),
      );

      if (currentPageRules) {
        if (!currentPageRules.blockedUrlPatterns) {
          currentPageRules.blockedUrlPatterns = [];
        }
        currentPageRules.blockedUrlPatterns.push(...addedPatterns);
      } else {
        rulesArray.push({
          host: window.location.origin,
          selectorList: [],
          blockedUrlPatterns: addedPatterns,
        });
      }

      const gistConfig = getGistConfig();
      if (!gistConfig.gistId || !gistConfig.token) {
        Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
        showGistConfigModal();
        return;
      }

      const { set } = useGist(
        gistConfig.gistId,
        gistConfig.token,
        gistConfig.fileName || "ad_selector_list.json"
      );

      set(rulesArray);
      GM_setValue("cachedRules", rulesArray);

      Toast.show('성공적으로 URL 차단 패턴(들)이 추가되었습니다. 적용을 위해 페이지를 새로고침합니다.');
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    });
  }

function handleShortcutAdd(finalSelector, targetElement = null) {
  showSelectorModal({
    initialElement: targetElement,
    initialSelector: finalSelector,
    type: 'shortcut',
    onConfirm: (result) => {
      const selectorStr = typeof result === 'object' ? result.selector : result;
      const keyStr = typeof result === 'object' ? result.key : '';
      const useWildcardDomain = typeof result === 'object' && result.useWildcardDomain;

      const hasCodeToRun = typeof result === 'object' && !!(result && (result.code || result.fn));
      if (!keyStr || (!selectorStr && !hasCodeToRun)) {
        Toast.show("단축키 키와 선택자(또는 실행할 코드)는 필수입니다.");
        return;
      }

      const targetHost = useWildcardDomain
        ? getWildcardDomain(window.location.origin)
        : window.location.origin;

      const hostKey = window.location.host || window.location.hostname;
      let currentPageRules = rulesArray.find((v) =>
        isMatch(v.host.replace(/^https?:\/\//, "").replace(/\/$/, ""), hostKey),
      );

      if (useWildcardDomain) {
        const wildcardMatch = rulesArray.find((v) =>
          v.host === targetHost || isMatch(v.host.replace(/^https?:\/\//, "").replace(/\/$/, ""), hostKey)
        );
        if (wildcardMatch) {
          currentPageRules = wildcardMatch;
          currentPageRules.host = targetHost;
        }
      }

      const isFunc = typeof result === 'object' && result.isFunc;
      const codeStr = typeof result === 'object' && result.code ? result.code : '';

      const fnName = typeof result === 'object' && result.fn ? String(result.fn).trim() : '';
      const fnArgs = typeof result === 'object' && Array.isArray(result.args) ? result.args : [];

      const newItem = {
        key: keyStr,
        target: selectorStr,
        isFunc: isFunc,
        code: codeStr,
        action: fnName ? 'wjl' : (isFunc ? 'code' : 'click'),
        createdAt: Date.now()
      };
      if (fnName) {
        newItem.fn = fnName;
        newItem.args = fnArgs;
      }

      if (!currentPageRules) {
        currentPageRules = {
          host: targetHost,
          selectorList: [],
          displayNoneSelectorList: [],
          customStyleList: [],
          blockedUrlPatterns: [],
          shortcuts: [],
        };
        rulesArray.push(currentPageRules);
      } else if (useWildcardDomain) {
        currentPageRules.host = targetHost;
      }

      if (!currentPageRules.shortcuts) currentPageRules.shortcuts = [];
      currentPageRules.shortcuts.push(newItem);
      currentPageRules.shortcuts = deduplicateShortcutList(currentPageRules.shortcuts);

      const gistConfig = getGistConfig();
      if (!gistConfig.gistId || !gistConfig.token) {
        Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
        showGistConfigModal();
        return;
      }

      const { set } = useGist(
        gistConfig.gistId,
        gistConfig.token,
        gistConfig.fileName || "ad_selector_list.json"
      );

      set(rulesArray);
      GM_setValue("cachedRules", rulesArray);
      initSiteShortcuts(rulesArray);
      Toast.show(`단축키 추가 완료: '${keyStr}' -> ${selectorStr || '코드 실행'}`);
    }
  });
}

function handleShortcutPickerClick() {
  startElementPicker((sel, el) => handleShortcutAdd(sel, el), { theme: 'purple' });
}

// 요소를 고르지 않고 모달을 바로 연다. 함수 이름 또는 코드를 입력하면 된다.
function handleShortcutFunctionClick() {
  handleShortcutAdd('', null);
}

function showDeleteModal({ coverSelectors = [], hideSelectors = [], customStyles = [], urlPatterns = [], shortcuts = [], selectValues = [], actions = [], onConfirm, onReplace }) {
  if (!document.getElementById('adblock-modal-style')) {
    const style = document.createElement('style');
    style.id = 'adblock-modal-style';
    style.textContent = `
      .adblock-modal-overlay {
        position: fixed;
        top: 0; left: 0; right: 0; bottom: 0;
        background: rgba(0, 0, 0, 0.65);
        backdrop-filter: blur(4px);
        z-index: 2147483646;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
      }
      .adblock-modal-content {
        background: #181825;
        color: #cdd6f4;
        border-radius: 12px;
        width: 100%;
        max-width: 620px;
        max-height: 85vh;
        display: flex;
        flex-direction: column;
        box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
        border: 1px solid #313244;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        box-sizing: border-box;
      }
      .adblock-modal-header {
        padding: 14px 18px;
        border-bottom: 1px solid #313244;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-weight: 600;
        font-size: 15px;
        background: #11111b;
      }
      .adblock-modal-close-btn {
        background: transparent;
        border: none;
        color: #a6adc8;
        font-size: 18px;
        cursor: pointer;
        padding: 2px 6px;
        border-radius: 4px;
      }
      .adblock-modal-close-btn:hover {
        background: #313244;
        color: #f38ba8;
      }
      .adblock-modal-body {
        padding: 14px 18px;
        overflow-y: auto;
        flex: 1;
      }
      .adblock-modal-section-title {
        font-weight: 600;
        color: #89b4fa;
        margin-top: 14px;
        margin-bottom: 8px;
        font-size: 13px;
      }
      .adblock-modal-section-title:first-child {
        margin-top: 0;
      }
      .adblock-modal-item {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 8px 10px;
        border-radius: 6px;
        background: #1e1e2e;
        margin-bottom: 6px;
        cursor: pointer;
        transition: background 0.15s ease;
        word-break: break-all;
        border: 1px solid #313244;
      }
      .adblock-modal-item:hover {
        background: #313244;
      }
      .adblock-modal-item.is-checked {
        background: rgba(243, 139, 168, 0.18) !important;
        border-color: #f38ba8 !important;
      }
      .adblock-modal-item input[type="checkbox"] {
        appearance: checkbox !important;
        -webkit-appearance: checkbox !important;
        width: 16px !important;
        height: 16px !important;
        min-width: 16px !important;
        display: inline-block !important;
        opacity: 1 !important;
        visibility: visible !important;
        position: static !important;
        margin-top: 2px !important;
        margin-right: 2px !important;
        cursor: pointer !important;
        accent-color: #f38ba8 !important;
      }
      .adblock-modal-footer {
        padding: 12px 18px;
        border-top: 1px solid #313244;
        display: flex;
        justify-content: space-between;
        align-items: center;
        background: #11111b;
      }
      .adblock-modal-tools {
        display: flex;
        gap: 8px;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      .adblock-modal-btn-accent {
        background: #89b4fa;
        color: #11111b;
      }
      .adblock-modal-btn {
        padding: 6px 12px;
        border-radius: 6px;
        border: none;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: opacity 0.15s ease;
      }
      .adblock-modal-btn:hover {
        opacity: 0.85;
      }
      .adblock-modal-btn-secondary {
        background: #313244;
        color: #cdd6f4;
      }
      .adblock-modal-btn-danger {
        background: #f38ba8;
        color: #11111b;
      }
      .adblock-modal-num-input {
        width: 100%;
        padding: 8px 12px;
        border-radius: 6px;
        border: 1px solid #313244;
        background: #11111b;
        color: #cdd6f4;
        font-size: 13px;
        box-sizing: border-box;
        margin-bottom: 12px;
        outline: none;
        transition: border-color 0.15s ease;
      }
      .adblock-modal-num-input:focus {
        border-color: #89b4fa;
      }
      .adblock-modal-header-actions {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .adblock-modal-replace-btn {
        padding: 4px 10px;
        font-size: 12px;
      }
      .adblock-replace-overlay {
        position: fixed;
        top: 0; left: 0; right: 0; bottom: 0;
        background: rgba(0, 0, 0, 0.45);
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
      }
      .adblock-replace-card {
        width: 100%;
        max-width: 420px;
        background: #181825;
        color: #cdd6f4;
        border: 1px solid #313244;
        border-radius: 12px;
        box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
        padding: 16px;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .adblock-replace-card h3 {
        margin: 0 0 6px;
        font-size: 15px;
        font-weight: 600;
      }
      .adblock-replace-scope {
        margin: 0 0 12px;
        color: #a6adc8;
        font-size: 12px;
        line-height: 1.45;
      }
      .adblock-replace-card label {
        display: block;
        margin-bottom: 10px;
        color: #a6adc8;
        font-size: 12px;
        font-weight: 500;
      }
      .adblock-replace-card input {
        display: block;
        width: 100%;
        margin-top: 4px;
        padding: 8px 12px;
        border-radius: 6px;
        border: 1px solid #313244;
        background: #11111b;
        color: #cdd6f4;
        font-size: 13px;
        box-sizing: border-box;
        outline: none;
      }
      .adblock-replace-card input:focus {
        border-color: #89b4fa;
      }
      .adblock-replace-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 4px;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  const overlay = document.createElement('div');
  overlay.className = 'adblock-modal-overlay';

  const modal = document.createElement('div');
  modal.className = 'adblock-modal-content';

  const header = document.createElement('div');
  header.className = 'adblock-modal-header';

  const headerTitle = document.createElement('span');
  headerTitle.textContent = '⚙️ 설정 제거 창';

  const headerActions = document.createElement('div');
  headerActions.className = 'adblock-modal-header-actions';

  const replaceBtn = document.createElement('button');
  replaceBtn.type = 'button';
  replaceBtn.className = 'adblock-modal-btn adblock-modal-btn-accent adblock-modal-replace-btn';
  replaceBtn.textContent = '바꾸기';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'adblock-modal-close-btn';
  closeBtn.textContent = '×';

  headerActions.appendChild(replaceBtn);
  headerActions.appendChild(closeBtn);
  header.appendChild(headerTitle);
  header.appendChild(headerActions);

  const body = document.createElement('div');
  body.className = 'adblock-modal-body';

  const inputContainer = document.createElement('div');
  inputContainer.innerHTML = `
    <input type="text" class="adblock-modal-num-input" placeholder="삭제할 번호 입력 (예: 1-3, 7, 9)" />
  `;
  const numInput = inputContainer.querySelector('input');
  body.appendChild(inputContainer);

  let totalIndex = 0;
  const checkboxes = [];

  function createSection(titleText, items, type) {
    if (!items || items.length === 0) return;

    const parsedItems = items.map((rawItem, idx) => {
      const parsed = parseRuleItem(rawItem);
      return {
        text: parsed.text,
        createdAt: parsed.createdAt,
        originalIndex: idx
      };
    });

    // 오래된 순 -> 최신순 오름차순 정렬 (최신 항목이 맨 밑에 출력)
    parsedItems.sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeA - timeB;
    });

    const title = document.createElement('div');
    title.className = 'adblock-modal-section-title';
    title.textContent = `${titleText} (${parsedItems.length})`;
    body.appendChild(title);

    parsedItems.forEach((item) => {
      totalIndex++;
      const itemEl = document.createElement('label');
      itemEl.className = 'adblock-modal-item';
      itemEl.style.display = 'flex';
      itemEl.style.alignItems = 'center';
      itemEl.style.justifyContent = 'space-between';
      
      const leftBox = document.createElement('div');
      leftBox.style.display = 'flex';
      leftBox.style.alignItems = 'center';
      leftBox.style.gap = '8px';
      leftBox.style.flex = '1';
      leftBox.style.minWidth = '0';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.type = type;
      cb.dataset.index = item.originalIndex;
      checkboxes.push(cb);

      cb.addEventListener('change', updateCount);

      const labelText = document.createElement('span');
      labelText.style.wordBreak = 'break-all';
      labelText.style.color = '#ffffff';
      labelText.textContent = `${totalIndex}. ${item.text}`;

      leftBox.appendChild(cb);
      leftBox.appendChild(labelText);
      itemEl.appendChild(leftBox);

      if (item.createdAt) {
        const dateSpan = document.createElement('span');
        dateSpan.style.fontSize = '11px';
        dateSpan.style.color = '#ffab40';
        dateSpan.style.whiteSpace = 'nowrap';
        dateSpan.style.marginLeft = '10px';
        dateSpan.style.background = 'rgba(255, 171, 64, 0.12)';
        dateSpan.style.padding = '2px 6px';
        dateSpan.style.borderRadius = '4px';
        dateSpan.style.fontFamily = 'monospace';
        dateSpan.textContent = formatShortDate(item.createdAt);
        itemEl.appendChild(dateSpan);
      }

      if (item.color) {
        const colorBadge = document.createElement('span');
        colorBadge.style.cssText = `display: inline-block; width: 12px; height: 12px; border-radius: 2px; background-color: ${item.color}; border: 1px solid rgba(255,255,255,0.3); vertical-align: middle; margin-right: 6px; flex-shrink: 0;`;
        colorBadge.title = `덮기 색상: ${item.color}`;
        itemEl.insertBefore(colorBadge, textSpan);
      }

      body.appendChild(itemEl);
    });
  }

  createSection('광고 선택자 (색상 덮기)', coverSelectors, 'cover');
  createSection('광고 선택자 (영역 제거 - display:none)', hideSelectors, 'hide');
  createSection('커스텀 주입 스타일 (Custom Style)', customStyles, 'custom');
  createSection('값 선택 (Select)', selectValues, 'selectValue');
  createSection('차단 광고 링크 (URL Pattern)', urlPatterns, 'url');
  createSection('단축키 규칙 (Shortcuts)', shortcuts, 'shortcut');
  createSection('동작 규칙 (actionList)', actions, 'action');

  numInput.addEventListener('input', () => {
    const text = numInput.value.trim();
    const selectedIndices = new Set();
    if (text) {
      const parts = text.split(',').map(s => s.trim()).filter(Boolean);
      parts.forEach(part => {
        if (part.includes('-')) {
          const rangeParts = part.split('-').map(s => s.trim());
          if (rangeParts.length === 2) {
            const start = parseInt(rangeParts[0], 10);
            const end = parseInt(rangeParts[1], 10);
            if (!isNaN(start) && !isNaN(end)) {
              const min = Math.min(start, end);
              const max = Math.max(start, end);
              for (let i = min; i <= max; i++) {
                if (i >= 1 && i <= checkboxes.length) {
                  selectedIndices.add(i);
                }
              }
            }
          }
        } else {
          const num = parseInt(part, 10);
          if (!isNaN(num) && num >= 1 && num <= checkboxes.length) {
            selectedIndices.add(num);
          }
        }
      });
    }

    checkboxes.forEach((cb, idx) => {
      cb.checked = selectedIndices.has(idx + 1);
    });
    updateCount();
  });

  const footer = document.createElement('div');
  footer.className = 'adblock-modal-footer';

  const countSpan = document.createElement('span');
  countSpan.style.color = '#a6adc8';
  countSpan.textContent = '0개 선택됨';

  const tools = document.createElement('div');
  tools.className = 'adblock-modal-tools';

  const toggleAllBtn = document.createElement('button');
  toggleAllBtn.className = 'adblock-modal-btn adblock-modal-btn-secondary';
  toggleAllBtn.textContent = '전체선택';
  let isAllSelected = false;

  toggleAllBtn.addEventListener('click', () => {
    isAllSelected = !isAllSelected;
    checkboxes.forEach(cb => cb.checked = isAllSelected);
    toggleAllBtn.textContent = isAllSelected ? '선택해제' : '전체선택';
    updateCount();
  });

  const assignBtn = document.createElement('button');
  assignBtn.className = 'adblock-modal-btn adblock-modal-btn-accent';
  assignBtn.textContent = '스위치에 담기';

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'adblock-modal-btn adblock-modal-btn-danger';
  deleteBtn.textContent = '선택 항목 삭제';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'adblock-modal-btn adblock-modal-btn-secondary';
  cancelBtn.textContent = '취소';

  tools.appendChild(toggleAllBtn);
  tools.appendChild(assignBtn);
  tools.appendChild(cancelBtn);
  tools.appendChild(deleteBtn);

  footer.appendChild(countSpan);
  footer.appendChild(tools);

  modal.appendChild(header);
  modal.appendChild(body);
  modal.appendChild(footer);
  overlay.appendChild(modal);

  function updateCount() {
    let checkedCount = 0;
    checkboxes.forEach(cb => {
      const itemEl = cb.closest('.adblock-modal-item');
      if (cb.checked) {
        checkedCount++;
        if (itemEl) itemEl.classList.add('is-checked');
      } else {
        if (itemEl) itemEl.classList.remove('is-checked');
      }
    });
    countSpan.textContent = `${checkedCount}개 선택됨`;
  }

  function closeModal() {
    overlay.remove();
  }

  closeBtn.addEventListener('click', closeModal);

  function getReplaceTargets() {
    const checked = checkboxes.filter(cb => cb.checked);
    if (checked.length === 0 || checked.length === checkboxes.length) return checkboxes.slice();
    return checked;
  }

  function replaceScopeText(targets) {
    if (checkboxes.length === 0) return '바꿀 항목이 없습니다.';
    if (targets.length === checkboxes.length) {
      const checked = checkboxes.filter(cb => cb.checked).length;
      if (checked === 0) return `체크된 항목이 없어 전체 ${targets.length}개에서 바꿉니다.`;
      return `전체가 선택되어 ${targets.length}개 모두에서 바꿉니다.`;
    }
    return `선택된 ${targets.length}개 항목에서만 바꿉니다.`;
  }

  replaceBtn.addEventListener('click', () => {
    if (checkboxes.length === 0) {
      Toast.show('바꿀 항목이 없습니다.');
      return;
    }
    const existing = document.querySelector('.adblock-replace-overlay');
    if (existing) existing.remove();

    const targets = getReplaceTargets();
    const overlayEl = document.createElement('div');
    overlayEl.className = 'adblock-replace-overlay';

    const card = document.createElement('div');
    card.className = 'adblock-replace-card';

    const title = document.createElement('h3');
    title.textContent = '문자열 바꾸기';

    const scope = document.createElement('p');
    scope.className = 'adblock-replace-scope';
    scope.textContent = replaceScopeText(targets);

    const fromLabel = document.createElement('label');
    fromLabel.textContent = '찾을 문자열';
    const fromInput = document.createElement('input');
    fromInput.type = 'text';
    fromInput.placeholder = '예: dAjJOT';
    fromInput.autocomplete = 'off';
    fromLabel.appendChild(fromInput);

    const toLabel = document.createElement('label');
    toLabel.textContent = '바꿀 문자열';
    const toInput = document.createElement('input');
    toInput.type = 'text';
    toInput.placeholder = '새 문자열';
    toInput.autocomplete = 'off';
    toLabel.appendChild(toInput);

    const actions = document.createElement('div');
    actions.className = 'adblock-replace-actions';

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'adblock-modal-btn adblock-modal-btn-secondary';
    dismissBtn.textContent = '취소';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'adblock-modal-btn adblock-modal-btn-accent';
    applyBtn.textContent = '바꾸기';

    actions.appendChild(dismissBtn);
    actions.appendChild(applyBtn);
    card.appendChild(title);
    card.appendChild(scope);
    card.appendChild(fromLabel);
    card.appendChild(toLabel);
    card.appendChild(actions);
    overlayEl.appendChild(card);

    function closeReplace() {
      overlayEl.remove();
    }

    dismissBtn.addEventListener('click', closeReplace);
    overlayEl.addEventListener('click', (e) => {
      if (e.target === overlayEl) closeReplace();
    });
    fromInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        toInput.focus();
      }
    });
    toInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyBtn.click();
      }
    });

    applyBtn.addEventListener('click', () => {
      const from = fromInput.value.trim();
      const to = toInput.value.trim();
      if (!from) {
        Toast.show('찾을 문자열을 입력해주세요.');
        fromInput.focus();
        return;
      }
      if (from === to) {
        Toast.show('찾을 문자열과 바꿀 문자열이 같습니다.');
        return;
      }

      const selectedTargets = getReplaceTargets().map(cb => ({
        type: cb.dataset.type,
        index: parseInt(cb.dataset.index, 10)
      }));
      const changed = onReplace({ targets: selectedTargets, from, to });
      if (!changed) return;
      closeReplace();
      closeModal();
    });

    document.body.appendChild(overlayEl);
    fromInput.focus();
  });
  cancelBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  assignBtn.addEventListener('click', () => {
    const selected = checkboxes.filter(cb => cb.checked);
    if (selected.length === 0) {
      Toast.show('스위치에 담을 항목을 선택해주세요.');
      return;
    }

    const rules = [];
    const seen = new Set();
    let skipped = 0;
    selected.forEach(cb => {
      const type = cb.dataset.type;
      const index = parseInt(cb.dataset.index, 10);
      const list = type === 'cover' ? coverSelectors : type === 'hide' ? hideSelectors : type === 'custom' ? customStyles : null;
      if (!list) {
        skipped++;
        return;
      }
      const selector = ruleSelectorKey(list[index]);
      if (!selector) return;
      const id = `${type}\n${selector}`;
      if (seen.has(id)) return;
      seen.add(id);
      rules.push({ type, selector });
    });

    if (rules.length === 0) {
      Toast.show('영역 제거, 스타일 주입, 색상 덮기만 스위치에 담을 수 있습니다.');
      return;
    }

    showToggleAssignDialog(rules, {
      skipped,
      onDone: (message) => {
        closeModal();
        Toast.show(message);
      }
    });
  });

  deleteBtn.addEventListener('click', () => {
    const selected = checkboxes.filter(cb => cb.checked).map(cb => ({
      type: cb.dataset.type,
      index: parseInt(cb.dataset.index, 10)
    }));

    if (selected.length === 0) {
      Toast.show('삭제할 항목을 선택해주세요.');
      return;
    }

    closeModal();
    onConfirm(selected);
  });

  document.body.appendChild(overlay);
}

  function handleStyleInjectClick() {
    startElementPicker((sel, el) => handleSelectorAdd(sel, 'style', el));
  }

  async function handleDeleteListClick() {
    const hostKey = window.location.host || window.location.hostname;
    let currentPageRules = rulesArray.find((v) =>
      isMatch(v.host.replace(/^https?:\/\//, ""), hostKey),
    );

    if (!currentPageRules) {
      Toast.show('이 사이트에 등록된 규칙이 없습니다.');
      return;
    }

    const coverSelectors = deduplicateRuleList(currentPageRules.selectorList || []);
    const hideSelectors = deduplicateRuleList(currentPageRules.displayNoneSelectorList || []);
    const customStyles = deduplicateRuleList(currentPageRules.customStyleList || []);
    const selectValues = deduplicateRuleList(currentPageRules.selectValueList || []);
    const urlPatterns = deduplicateRuleList(currentPageRules.blockedUrlPatterns || []);
    const shortcuts = deduplicateShortcutList(currentPageRules.shortcuts || []);
    const actions = deduplicateActionList(currentPageRules.actionList || []);

    if (coverSelectors.length === 0 && hideSelectors.length === 0 && customStyles.length === 0 && selectValues.length === 0 && urlPatterns.length === 0 && shortcuts.length === 0 && actions.length === 0) {
      Toast.show('이 사이트에 등록된 설정 항목이 없습니다.');
      return;
    }

    showDeleteModal({
      coverSelectors,
      hideSelectors,
      customStyles,
      urlPatterns,
      shortcuts,
      selectValues,
      actions,
      onReplace: ({ targets, from, to }) => {
        const lists = {
          cover: coverSelectors,
          hide: hideSelectors,
          custom: customStyles,
          selectValue: selectValues,
          url: urlPatterns,
          shortcut: shortcuts,
          action: actions
        };
        const togglePairs = [];
        let changedCount = 0;

        targets.forEach((target) => {
          const list = lists[target.type];
          if (!list || list[target.index] == null) return;
          const beforeKey = ruleSelectorKey(list[target.index]);
          const result = replaceStringsInRuleItem(list[target.index], from, to);
          if (typeof list[target.index] === "string") list[target.index] = result.item;
          if (!result.changed) return;
          changedCount++;
          const afterKey = ruleSelectorKey(list[target.index]);
          if (beforeKey && afterKey && beforeKey !== afterKey && (target.type === "cover" || target.type === "hide" || target.type === "custom")) {
            togglePairs.push({ type: target.type, before: beforeKey, after: afterKey });
          }
        });

        if (changedCount === 0) {
          Toast.show("바꿀 문자열을 찾지 못했습니다.");
          return false;
        }

        currentPageRules.selectorList = deduplicateRuleList(coverSelectors);
        currentPageRules.displayNoneSelectorList = deduplicateRuleList(hideSelectors);
        currentPageRules.customStyleList = deduplicateRuleList(customStyles);
        currentPageRules.selectValueList = deduplicateRuleList(selectValues);
        currentPageRules.blockedUrlPatterns = deduplicateRuleList(urlPatterns);
        currentPageRules.shortcuts = deduplicateShortcutList(shortcuts);
        currentPageRules.actionList = deduplicateActionList(actions);

        const toggleSave = renameToggleRuleSelectors(togglePairs);
        Toast.show(`${changedCount}개 항목에서 문자열을 바꿨습니다. 적용을 위해 새로고침합니다.`);

        GM_setValue("cachedRules", rulesArray);
        checkAndApply(rulesArray);
        initSiteShortcuts(rulesArray);

        const gistConfig = getGistConfig();
        if (!gistConfig.gistId || !gistConfig.token) {
          Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
          showGistConfigModal();
          return true;
        }

        const { set } = useGist(
          gistConfig.gistId,
          gistConfig.token,
          gistConfig.fileName || "ad_selector_list.json"
        );

        Promise.all([
          Promise.resolve(toggleSave),
          set(rulesArray)
        ]).finally(() => {
          setTimeout(() => {
            window.location.reload();
          }, 1200);
        });
        return true;
      },
      onConfirm: async (selectedItems) => {
        const coverToDelete = [];
        const hideToDelete = [];
        const customToDelete = [];
        const urlsToDelete = [];
        const shortcutsToDelete = [];
        const selectValuesToDelete = [];
        const actionsToDelete = [];

        const removedToggleRules = [];
        selectedItems.forEach(item => {
          if (item.type === 'cover') coverToDelete.push(item.index);
          else if (item.type === 'hide') hideToDelete.push(item.index);
          else if (item.type === 'custom') customToDelete.push(item.index);
          else if (item.type === 'url') urlsToDelete.push(item.index);
          else if (item.type === 'shortcut') shortcutsToDelete.push(item.index);
          else if (item.type === 'selectValue') selectValuesToDelete.push(item.index);
          else if (item.type === 'action') actionsToDelete.push(item.index);

          const list = item.type === 'cover' ? coverSelectors : item.type === 'hide' ? hideSelectors : item.type === 'custom' ? customStyles : null;
          if (!list) return;
          const selector = ruleSelectorKey(list[item.index]);
          if (selector) removedToggleRules.push({ type: item.type, selector });
        });
        if (removedToggleRules.length > 0) removeRulesFromToggleGroups(removedToggleRules);

        coverToDelete.sort((a, b) => b - a);
        hideToDelete.sort((a, b) => b - a);
        customToDelete.sort((a, b) => b - a);
        urlsToDelete.sort((a, b) => b - a);
        shortcutsToDelete.sort((a, b) => b - a);
        selectValuesToDelete.sort((a, b) => b - a);
        actionsToDelete.sort((a, b) => b - a);

        coverToDelete.forEach(idx => {
          currentPageRules.selectorList.splice(idx, 1);
        });

        hideToDelete.forEach(idx => {
          currentPageRules.displayNoneSelectorList.splice(idx, 1);
        });

        customToDelete.forEach(idx => {
          if (currentPageRules.customStyleList) {
            currentPageRules.customStyleList.splice(idx, 1);
          }
        });

        urlsToDelete.forEach(idx => {
          currentPageRules.blockedUrlPatterns.splice(idx, 1);
        });

        shortcutsToDelete.forEach(idx => {
          if (currentPageRules.shortcuts) {
            currentPageRules.shortcuts.splice(idx, 1);
          }
        });

        selectValuesToDelete.forEach(idx => {
          if (currentPageRules.selectValueList) {
            currentPageRules.selectValueList.splice(idx, 1);
          }
        });

        actionsToDelete.forEach(idx => {
          actions.splice(idx, 1);
        });
        currentPageRules.actionList = actions;

        Toast.show('선택한 차단/단축키 항목이 삭제되었습니다. 적용을 위해 새로고침합니다.');

        GM_setValue("cachedRules", rulesArray);
        checkAndApply(rulesArray);
        initSiteShortcuts(rulesArray);

        const gistConfig = getGistConfig();
        if (!gistConfig.gistId || !gistConfig.token) {
          Toast.show("Gist 설정 정보가 없습니다. 먼저 Gist ID와 Token을 설정해주세요.");
          showGistConfigModal();
          return;
        }

        const { set } = useGist(
          gistConfig.gistId,
          gistConfig.token,
          gistConfig.fileName || "ad_selector_list.json"
        );

        set(rulesArray).finally(() => {
          setTimeout(() => {
            window.location.reload();
          }, 1200);
        });
      }
    });
  }



  const setupFloatingButton = () => {
    const isBlacklisted = checkIsBlacklisted();

    window.__adblock_openGistConfig = () => showGistConfigModal();
    window.__adblock_openDeleteList = handleDeleteListClick;
    window.__adblock_toggleBlacklist = isBlacklisted ? handleBlacklistReleaseClick : handleBlacklistClick;

    registerTampermonkeyMenuCommands(isBlacklisted);

    makeButtonGroups({
      handleManualClick,
      handlePickerCoverClick,
      handlePickerHideClick,
      handleStyleInjectClick,
      handleSelectValueClick,
      handleShortcutClick: handleShortcutPickerClick,
      handleShortcutFnClick: handleShortcutFunctionClick,
      handleBlacklistClick: isBlacklisted ? handleBlacklistReleaseClick : handleBlacklistClick,
      handleUrlBlockClick,
      handleDeleteListClick,
      handleGistConfigClick: () => showGistConfigModal(),
      isBlacklisted
    });
    renderToggleDock();
    fetchToggleGroupsFromGist().then(() => {
      renderToggleDock();
      if (lastAppliedBundles) reapplyAdblockRules();
    });
  };

  setupFloatingButton();
  initBookmarkWidget();

  function ensureFloatingButtonExists() {
    ensureToggleDock();
    if (window.__adblock_isFloatingHidden) return;
    const targetParent = document.body || document.documentElement;
    if (!targetParent) return;

    let uiGroup = document.getElementById("adblock-ui-group");

    if (!uiGroup || !targetParent.contains(uiGroup)) {
      if (uiGroup) {
        targetParent.appendChild(uiGroup);
      } else {
        setupFloatingButton();
        uiGroup = document.getElementById("adblock-ui-group");
      }
    }

    if (!document.getElementById("adblock-bookmark-ui-group")) {
      initBookmarkWidget();
    }

    if (uiGroup) {
      uiGroup.style.zIndex = "2147483647";
      uiGroup.style.display = "flex";
      uiGroup.style.visibility = "visible";
      uiGroup.style.opacity = "1";
    }
  }

  window.__adblock_ensureFloatingButton = ensureFloatingButtonExists;
  
  if (!window.__adblock_observerBound) {
    window.__adblock_observerBound = true;
    try {
      let debounceTimer = null;
      const debouncedEnsure = () => {
        if (debounceTimer) return;
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          ensureFloatingButtonExists();
        }, 500);
      };
      const observer = new MutationObserver(debouncedEnsure);
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true });
      }
    } catch (e) {}
  }
  window.__adblock_toggleFloatingButton = function() {
    let uiGroup = document.getElementById("adblock-ui-group");
    const isCurrentlyVisible = uiGroup && uiGroup.style.display !== "none" && uiGroup.style.visibility !== "hidden";

    if (isCurrentlyVisible) {
      window.__adblock_isFloatingHidden = true;
      if (uiGroup) {
        uiGroup.style.display = "none";
      }
      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show("플로팅 버튼을 숨겼습니다.");
      }
    } else {
      window.__adblock_isFloatingHidden = false;
      ensureFloatingButtonExists();
      if (typeof Toast !== "undefined" && Toast.show) {
        Toast.show("플로팅 버튼을 띄웠습니다.");
      }
    }
    if (typeof refreshAdblockMenuCommands === 'function') refreshAdblockMenuCommands();
  };

  setTimeout(ensureFloatingButtonExists, 3000);
  setTimeout(ensureFloatingButtonExists, 5000);
  setInterval(ensureFloatingButtonExists, 5000);

  clipboardEventListener({ handleClick: handleManualClick });

  // 블랙리스트 페이지에서는 광고 차단 룰(덮기, 숨기기, 스타일 주입 등)을 적용하지 않음
  if (checkIsBlacklisted()) {
    if (adblockStyleElement) {
      applyAdblockRules([]);
    }
    console.log(`[Dynamic Ad Blocker] 블랙리스트 사이트이므로 광고 차단 룰 적용을 생략합니다. (플로팅 버튼은 유지)`);
    return;
  }

  const hostKey = window.location.host || window.location.hostname;
  const supportedPages = rulesArray.some((v) =>
    isMatch(v.host.replace(/^https?:\/\//, ""), hostKey),
  );
  if (!supportedPages) {
    if (adblockStyleElement) {
      applyAdblockRules([]);
    }
    return;
  }

  checkAndApply(rulesArray);
}

// ==========================================================================
// 🚀 Dynamic Ad Blocker 실행 진입점 (블랙리스트 엄격 제어)
// ==========================================================================
const isCurrentFrameBlacklisted = checkIsBlacklisted();

// 1. 하위 iframe 내부인 경우: 상위 조상이 블랙리스트이면 즉시 완전 종료
if (window.top !== window.self) {
  if (isCurrentFrameBlacklisted) {
    return;
  }
  initRuntimeAdblockHooks();
} else {
  // 2. 최상위 메인 창인 경우:
  registerTampermonkeyMenuCommands(isCurrentFrameBlacklisted);

  if (!isCurrentFrameBlacklisted) {
    initEventListenerTracker();
    initRuntimeAdblockHooks();
  } else {
    console.log(`[Dynamic Ad Blocker] ⛔ 블랙리스트 사이트: 광고 차단/스타일 주입은 중단되며, 플로팅 버튼(해제 버튼)은 유지됩니다.`);
  }

  // [핵심] 최상위 창에서는 플로팅 버튼 노출 및 제어를 위해 main()을 항상 실행
  main();
}

