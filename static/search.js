// Client-side transcript search. The index is split into one file per year the
// episodes look back on, loaded on demand from search/index.json.

var SearchCore = (function () {
  "use strict";

  function normalise(text) {
    return String(text)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/['\u2018\u2019\u02bc]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  // Quoted text is a phrase; every other word has to appear too.
  function parseQuery(query) {
    var phrases = [];
    var terms = [];
    var pattern = /"([^"]*)(?:"|$)|(\S+)/g;
    var match;
    function addTerm(term) {
      if (term && terms.indexOf(term) < 0) terms.push(term);
    }
    while ((match = pattern.exec(String(query))) !== null) {
      if (match[1] !== undefined) {
        var phrase = normalise(match[1]);
        if (!phrase) continue;
        if (phrase.indexOf(" ") < 0) addTerm(phrase);
        else if (phrases.indexOf(phrase) < 0) phrases.push(phrase);
      } else {
        normalise(match[2]).split(" ").forEach(addTerm);
      }
    }
    return { phrases: phrases, terms: terms, empty: phrases.length === 0 && terms.length === 0 };
  }

  // 0 when the text does not match. Whole words score higher than word beginnings.
  function score(normalisedText, query) {
    var padded = " " + normalisedText + " ";
    var total = 0;
    var i;
    for (i = 0; i < query.phrases.length; i++) {
      if (padded.indexOf(" " + query.phrases[i] + " ") < 0) return 0;
      total += 10;
    }
    for (i = 0; i < query.terms.length; i++) {
      if (padded.indexOf(" " + query.terms[i]) < 0) return 0;
      total += padded.indexOf(" " + query.terms[i] + " ") >= 0 ? 3 : 1;
    }
    return total;
  }

  // [start, end] character ranges in the original text to highlight.
  function highlightRanges(text, query) {
    var phraseWords = {};
    query.phrases.forEach(function (phrase) {
      phrase.split(" ").forEach(function (word) { phraseWords[word] = true; });
    });
    var ranges = [];
    var token = /[A-Za-z0-9\u00C0-\u024F'\u2018\u2019]+/g;
    var match;
    while ((match = token.exec(text)) !== null) {
      var word = normalise(match[0]);
      if (!word) continue;
      var hit = phraseWords[word] === true;
      for (var i = 0; !hit && i < query.terms.length; i++) {
        if (word.indexOf(query.terms[i]) === 0) hit = true;
      }
      if (hit) ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
  }

  function timestamp(seconds) {
    var total = Math.max(0, Math.floor(seconds));
    var hours = Math.floor(total / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var secs = total % 60;
    var pad = function (value) { return (value < 10 ? "0" : "") + value; };
    return hours ? hours + ":" + pad(minutes) + ":" + pad(secs) : minutes + ":" + pad(secs);
  }

  return { normalise: normalise, parseQuery: parseQuery, score: score, highlightRanges: highlightRanges, timestamp: timestamp };
})();

(function () {
  "use strict";
  if (typeof document === "undefined") return;
  var form = document.getElementById("search-form");
  if (!form) return;

  var input = document.getElementById("q");
  var speakerSelect = document.getElementById("speaker");
  var yearSelect = document.getElementById("year");
  var sortSelect = document.getElementById("sort");
  var status = document.getElementById("search-status");
  var results = document.getElementById("results");
  var more = document.getElementById("more");
  var PAGE_SIZE = 50;

  var manifest = null;
  var shardCache = {};
  var matches = [];
  var shown = 0;
  var runCount = 0;
  var debounce = null;

  function readParams() {
    var params = new URLSearchParams(window.location.search);
    input.value = params.get("q") || "";
    speakerSelect.value = params.get("speaker") || "";
    yearSelect.value = params.get("year") || "";
    sortSelect.value = params.get("sort") || "relevance";
    if (sortSelect.selectedIndex < 0) sortSelect.value = "relevance";
  }

  function writeParams() {
    var params = new URLSearchParams();
    if (input.value.trim()) params.set("q", input.value.trim());
    if (speakerSelect.value) params.set("speaker", speakerSelect.value);
    if (yearSelect.value) params.set("year", yearSelect.value);
    if (sortSelect.value !== "relevance") params.set("sort", sortSelect.value);
    var query = params.toString();
    history.replaceState(null, "", query ? "?" + query : window.location.pathname);
  }

  function fetchJson(url) {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error(url + ": " + response.status);
      return response.json();
    });
  }

  function loadShard(entry) {
    if (!shardCache[entry.key]) {
      shardCache[entry.key] = fetchJson(entry.file).then(function (shard) {
        shard.normalised = shard.items.map(function (item) { return SearchCore.normalise(item[3]); });
        return shard;
      });
    }
    return shardCache[entry.key];
  }

  function totalEpisodes() {
    return manifest.shards.reduce(function (sum, shard) { return sum + shard.episodes; }, 0);
  }

  function compare(a, b) {
    var sort = sortSelect.value;
    if (sort === "relevance" && a.score !== b.score) return b.score - a.score;
    if (a.date !== b.date) return sort === "oldest" ? (a.date < b.date ? -1 : 1) : (a.date < b.date ? 1 : -1);
    if (a.slug !== b.slug) return a.slug < b.slug ? -1 : 1;
    return a.start - b.start;
  }

  function highlighted(text, query) {
    var fragment = document.createDocumentFragment();
    var position = 0;
    SearchCore.highlightRanges(text, query).forEach(function (range) {
      if (range[0] > position) fragment.appendChild(document.createTextNode(text.slice(position, range[0])));
      var mark = document.createElement("mark");
      mark.textContent = text.slice(range[0], range[1]);
      fragment.appendChild(mark);
      position = range[1];
    });
    if (position < text.length) fragment.appendChild(document.createTextNode(text.slice(position)));
    return fragment;
  }

  function renderMore(query) {
    var end = Math.min(matches.length, shown + PAGE_SIZE);
    var fragment = document.createDocumentFragment();
    for (var i = shown; i < end; i++) {
      var match = matches[i];
      var href = "../episodes/" + match.slug + "/#t" + match.start;
      var item = document.createElement("li");
      item.className = "result " + match.speakerClass;
      var meta = document.createElement("div");
      meta.className = "result-meta";
      var title = document.createElement("a");
      title.href = href;
      title.textContent = match.title;
      var time = document.createElement("a");
      time.className = "ts";
      time.href = href;
      time.textContent = SearchCore.timestamp(match.start);
      var speaker = document.createElement("span");
      speaker.textContent = match.speaker;
      meta.appendChild(title);
      meta.appendChild(time);
      meta.appendChild(speaker);
      var text = document.createElement("p");
      text.appendChild(highlighted(match.text, query));
      item.appendChild(meta);
      item.appendChild(text);
      fragment.appendChild(item);
    }
    results.appendChild(fragment);
    shown = end;
    more.hidden = shown >= matches.length;
  }

  function run() {
    var thisRun = ++runCount;
    writeParams();
    results.textContent = "";
    more.hidden = true;
    matches = [];
    shown = 0;
    var query = SearchCore.parseQuery(input.value);
    if (query.empty) {
      status.textContent = "Search " + totalEpisodes() + " transcripts for a word, a name or a \u201cquoted phrase\u201d.";
      return;
    }
    var wanted = manifest.shards.filter(function (shard) { return !yearSelect.value || shard.key === yearSelect.value; });
    status.textContent = "Searching\u2026";
    Promise.all(wanted.map(loadShard)).then(function (shards) {
      if (thisRun !== runCount) return;
      var speakerFilter = speakerSelect.value;
      var episodes = {};
      shards.forEach(function (shard) {
        for (var i = 0; i < shard.items.length; i++) {
          var item = shard.items[i];
          var speaker = manifest.speakers[item[2]] || ["Unknown", ""];
          if (speakerFilter && speaker[0] !== speakerFilter) continue;
          var points = SearchCore.score(shard.normalised[i], query);
          if (!points) continue;
          var episode = shard.episodes[item[0]];
          episodes[episode[0]] = true;
          matches.push({
            score: points,
            slug: episode[0],
            title: episode[1],
            date: episode[2],
            start: item[1],
            speaker: speaker[0],
            speakerClass: speaker[1],
            text: item[3]
          });
        }
      });
      matches.sort(compare);
      var episodeCount = Object.keys(episodes).length;
      status.textContent = matches.length
        ? matches.length.toLocaleString() + (matches.length === 1 ? " match" : " matches") + " in " + episodeCount + (episodeCount === 1 ? " episode" : " episodes")
        : "No matches. Names are often spelt the way they sound, so try a shorter word or a different spelling.";
      renderMore(query);
    }).catch(function () {
      if (thisRun !== runCount) return;
      status.textContent = "The search index could not be loaded. Search needs the site to be served over the web, for example with `duocast site serve`.";
    });
  }

  function schedule() {
    clearTimeout(debounce);
    debounce = setTimeout(run, 250);
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    clearTimeout(debounce);
    run();
  });
  input.addEventListener("input", schedule);
  [speakerSelect, yearSelect, sortSelect].forEach(function (select) { select.addEventListener("change", run); });
  more.addEventListener("click", function () { renderMore(SearchCore.parseQuery(input.value)); });

  readParams();
  status.textContent = "Loading the search index\u2026";
  fetchJson("index.json").then(function (data) {
    manifest = data;
    run();
  }).catch(function () {
    status.textContent = "The search index could not be loaded. Search needs the site to be served over the web, for example with `duocast site serve`.";
  });
})();
