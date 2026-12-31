// Speeds up the public event page. The app code is large and the page only learns its cover picture after the app has
// loaded and asked the API, so the picture starts downloading last. This small file starts the same request and the
// picture download right away, while the app is still loading. It changes nothing on the page: the app asks again as
// usual, and a failure here is ignored. Loaded from a file so the CSP needs no 'unsafe-inline'.
(function () {
  var match = /^\/event\/([^/?#]+)\/?$/.exec(window.location.pathname);
  if (!match) return;
  var meta = document.querySelector('meta[name="api-base"]');
  var base = (meta && meta.getAttribute("content")) || "";
  if (!/^https?:\/\/[^/]+$/.test(base)) base = "";
  var head = document.head;
  if (base) {
    var connect = document.createElement("link");
    connect.rel = "preconnect";
    connect.href = base;
    head.appendChild(connect);
  }
  try {
    fetch(base + "/api/public/events/" + match[1], { headers: { Accept: "application/json" } })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (data) {
        var cover = data && data.event && data.event.coverImageUrl;
        if (typeof cover !== "string" || !/^(https:\/\/|\/)/.test(cover)) return;
        var link = document.createElement("link");
        link.rel = "preload";
        link.as = "image";
        link.href = cover.charAt(0) === "/" ? base + cover : cover;
        link.setAttribute("fetchpriority", "high");
        head.appendChild(link);
      })
      .catch(function () {});
  } catch (e) {}
})();
