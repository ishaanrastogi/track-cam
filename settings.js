// Small values kept on the phone: total km and the learned forward direction
export const settings = {
  get: (k, d) => { try { const v = localStorage.getItem("trackcam-" + k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
  set: (k, v) => { try { localStorage.setItem("trackcam-" + k, JSON.stringify(v)); } catch (_) {} },
};
