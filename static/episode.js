// Episode page: timestamps play the audio, deep links (#t1234 or #t=1234) land on
// the right paragraph, and the paragraph being played is highlighted.
(function () {
  "use strict";
  var transcript = document.querySelector(".transcript");
  if (!transcript) return;
  var audio = document.getElementById("player");
  var follow = document.getElementById("follow");
  var offset = parseFloat(transcript.getAttribute("data-offset")) || 0;
  var segments = Array.prototype.slice.call(transcript.querySelectorAll(".seg[data-t]"));
  var starts = segments.map(function (segment) { return parseFloat(segment.getAttribute("data-t")); });
  var currentIndex = -1;

  // Index of the last paragraph that starts at or before `seconds`.
  function indexAt(seconds) {
    var low = 0;
    var high = starts.length - 1;
    var found = -1;
    while (low <= high) {
      var middle = (low + high) >> 1;
      if (starts[middle] <= seconds + 0.01) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return found;
  }

  function isVisible(element) {
    var box = element.getBoundingClientRect();
    var bottomLimit = window.innerHeight - (audio ? 90 : 0);
    return box.top >= 0 && box.bottom <= bottomLimit;
  }

  function mark(index, scroll) {
    if (index === currentIndex) return;
    if (currentIndex >= 0 && segments[currentIndex]) segments[currentIndex].classList.remove("now");
    currentIndex = index;
    var segment = segments[index];
    if (!segment) return;
    segment.classList.add("now");
    if (scroll && !isVisible(segment)) segment.scrollIntoView({ block: "center" });
  }

  function seek(seconds, play) {
    if (!audio) return;
    try {
      audio.currentTime = Math.max(0, seconds + offset);
    } catch (error) { /* not seekable until metadata loads */ }
    if (play) {
      var attempt = audio.play();
      if (attempt && attempt.catch) attempt.catch(function () {});
    }
  }

  function timeFromHash() {
    var match = /^#t=?(\d+(?:\.\d+)?)$/.exec(window.location.hash);
    return match ? parseFloat(match[1]) : null;
  }

  // A whole-second link such as #t94 names the paragraph whose id is t94, which can
  // start a fraction later (94.25). Other times land in the paragraph playing then.
  function goTo(seconds, play) {
    var anchored = seconds === Math.floor(seconds) ? document.getElementById("t" + seconds) : null;
    var index = anchored ? segments.indexOf(anchored) : indexAt(seconds);
    if (index < 0) index = Math.max(0, indexAt(seconds));
    mark(index, true);
    seek(anchored && segments[index] === anchored ? starts[index] : seconds, play);
  }

  transcript.addEventListener("click", function (event) {
    var link = event.target.closest("a.ts");
    if (!link) return;
    event.preventDefault();
    var segment = link.closest(".seg");
    var seconds = parseFloat(segment.getAttribute("data-t"));
    history.replaceState(null, "", "#t" + Math.floor(seconds));
    currentIndex = -1;
    mark(segments.indexOf(segment), false);
    seek(seconds, true);
  });

  document.querySelectorAll("[data-seek]").forEach(function (link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      var seconds = parseFloat(link.getAttribute("data-seek"));
      history.replaceState(null, "", "#t" + Math.floor(seconds));
      goTo(seconds, false);
    });
  });

  window.addEventListener("hashchange", function () {
    var seconds = timeFromHash();
    if (seconds !== null) goTo(seconds, false);
  });

  if (audio) {
    audio.addEventListener("timeupdate", function () {
      var index = indexAt(audio.currentTime - offset);
      if (index >= 0) mark(index, follow && follow.checked);
    });
  }

  if (follow) {
    try { follow.checked = localStorage.getItem("follow") === "1"; } catch (error) { /* storage unavailable */ }
    follow.addEventListener("change", function () {
      try { localStorage.setItem("follow", follow.checked ? "1" : "0"); } catch (error) { /* storage unavailable */ }
      if (follow.checked && currentIndex >= 0) segments[currentIndex].scrollIntoView({ block: "center" });
    });
  }

  var initial = timeFromHash();
  if (initial !== null) goTo(initial, false);
})();
