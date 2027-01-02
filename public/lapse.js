/*! lapse browser snippet. Sends one "active today" signal per signed-in user per day. MIT. */
(function () {
  var script = document.currentScript;
  var key = script && script.getAttribute("data-key");
  var host = (script && script.getAttribute("data-host")) || (script && new URL(script.src).origin) || "";
  var queued = Array.isArray(window.lapse) ? window.lapse : [];
  var user = null;
  var traits = {};

  function utcToday() {
    return new Date().toISOString().slice(0, 10);
  }

  function send(feature) {
    if (!user || !key) return;
    var mark = "lapse:" + key + ":" + user + ":" + (traits.account || "") + ":" + (traits.plan || "") + (feature ? ":f:" + feature : "");
    try {
      if (localStorage.getItem(mark) === utcToday()) return;
      localStorage.setItem(mark, utcToday());
    } catch (e) {
      /* storage blocked: send anyway, the server counts a user once per day */
    }
    var body = JSON.stringify({
      key: key,
      events: [{ userId: user, accountId: traits.account || undefined, plan: traits.plan || undefined, feature: feature || undefined }],
    });
    var url = host + "/v1/track";
    if (navigator.sendBeacon && navigator.sendBeacon(url, body)) return;
    fetch(url, { method: "POST", body: body, keepalive: true, mode: "cors" }).catch(function () {});
  }

  var api = {
    identify: function (id, t) {
      user = id == null ? null : String(id);
      traits = t || {};
      send();
    },
    feature: function (name) {
      if (name) send(String(name));
    },
    reset: function () {
      user = null;
      traits = {};
    },
  };

  window.lapse = {
    push: function (call) {
      var fn = call && api[call[0]];
      if (fn) fn.apply(null, Array.prototype.slice.call(call, 1));
    },
  };
  for (var i = 0; i < queued.length; i++) window.lapse.push(queued[i]);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") send();
  });
})();
