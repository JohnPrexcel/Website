var fileInput = document.getElementById('fileInput')
var chooseBtn = document.getElementById('chooseBtn')
var dropzone = document.getElementById('dropzone')
var preview = document.getElementById('preview')
var convertBtn = document.getElementById('convertBtn')
var copyBtn = document.getElementById('copyBtn')
var statusEl = document.getElementById('status')
var output = document.getElementById('output')
var language = document.getElementById('language')
var engine = document.getElementById('engine')
var azurePanel = document.getElementById('azurePanel')
var azureEndpoint = document.getElementById('azureEndpoint')
var azureKey = document.getElementById('azureKey')
var mapping = document.getElementById('mapping')
var fieldsEl = document.getElementById('fields')
var confidenceEl = document.getElementById('confidence')
var downloadJsonBtn = document.getElementById('downloadJsonBtn')
var downloadMdBtn = document.getElementById('downloadMdBtn')
var currentFile = null

function setStatus(msg) {
  statusEl.textContent = msg
}

chooseBtn.addEventListener('click', function () {
  fileInput.click()
})

fileInput.addEventListener('change', function (e) {
  if (!e.target.files || !e.target.files[0]) return
  loadFile(e.target.files[0])
})

dropzone.addEventListener('dragover', function (e) {
  e.preventDefault()
  dropzone.classList.add('dragover')
})

dropzone.addEventListener('dragleave', function () {
  dropzone.classList.remove('dragover')
})

dropzone.addEventListener('drop', function (e) {
  e.preventDefault()
  dropzone.classList.remove('dragover')
  var dt = e.dataTransfer
  if (!dt || !dt.files || !dt.files[0]) return
  loadFile(dt.files[0])
})

engine.addEventListener('change', function () {
  var v = engine.value
  if (v === 'azure') {
    azurePanel.classList.remove('hidden')
  } else {
    azurePanel.classList.add('hidden')
  }
})

function loadFile(file) {
  currentFile = file
  var url = URL.createObjectURL(file)
  preview.src = url
  preview.onload = function () { URL.revokeObjectURL(url) }
  convertBtn.disabled = false
  setStatus('Ready to convert')
}

convertBtn.addEventListener('click', function () {
  if (!currentFile) return
  output.value = ''
  fieldsEl.textContent = ''
  confidenceEl.textContent = ''
  copyBtn.disabled = true
  downloadJsonBtn.disabled = true
  downloadMdBtn.disabled = true
  setStatus('Starting OCR')
  if (engine.value === 'azure') {
    runAzure(currentFile).then(function (res) { handleResult(res) }).catch(function (err) { setStatus('Error: ' + (err && err.message ? err.message : 'Failed')) })
  } else {
    runTesseract(currentFile).then(function (res) { handleResult(res) }).catch(function (err) { setStatus('Error: ' + (err && err.message ? err.message : 'Failed')) })
  }
})

copyBtn.addEventListener('click', function () {
  if (!output.value) return
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(output.value).then(function () {
      setStatus('Copied to clipboard')
    }).catch(function () {
      setStatus('Copy failed')
    })
  } else {
    output.select()
    document.execCommand('copy')
    setStatus('Copied to clipboard')
  }
})

downloadJsonBtn.addEventListener('click', function () {
  if (!downloadJsonBtn.dataset.payload) return
  var a = document.createElement('a')
  a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(downloadJsonBtn.dataset.payload)
  a.download = 'notes.json'
  document.body.appendChild(a)
  a.click()
  a.remove()
})

downloadMdBtn.addEventListener('click', function () {
  if (!output.value) return
  var a = document.createElement('a')
  a.href = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(output.value)
  a.download = 'notes.md'
  document.body.appendChild(a)
  a.click()
  a.remove()
})

function toNotes(text) {
  var lines = String(text).split(/\r?\n/)
  var clean = []
  for (var i = 0; i < lines.length; i++) {
    var s = lines[i].trim()
    if (!s) continue
    if (/^[\-\*•]+\s*/.test(s)) s = s.replace(/^[\-\*•]+\s*/, '')
    clean.push('- ' + s)
  }
  return clean.join('\n')
}

function runTesseract(file) {
  return Tesseract.recognize(file, language.value, { logger: function (m) {
    if (m && typeof m.progress === 'number') {
      var pct = Math.round(m.progress * 100)
      setStatus(m.status + ' ' + pct + '%')
    } else if (m && m.status) {
      setStatus(m.status)
    }
  } }).then(function (res) {
    var data = res.data || {}
    var text = data.text || ''
    var lines = Array.isArray(data.lines) ? data.lines.map(function (ln) { return { text: ln.text || '', bbox: ln.bbox || ln.box || null, confidence: ln.confidence || 0 } }) : []
    var styles = tagStyles(lines)
    var avgConf = avgConfidence(lines)
    return { engine: 'tesseract', language: language.value, text: text, lines: lines, styles: styles, confidence: avgConf }
  })
}

function runAzure(file) {
  var ep = (azureEndpoint.value || '').trim()
  var key = (azureKey.value || '').trim()
  if (!ep || !key) return Promise.reject(new Error('Azure endpoint/key required'))
  setStatus('Uploading to Azure')
  return file.arrayBuffer().then(function (buf) {
    return fetch(ep.replace(/\/$/, '') + '/vision/v3.2/read/analyze', { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/octet-stream' }, body: buf })
  }).then(function (r) {
    var loc = r.headers.get('operation-location') || r.headers.get('Operation-Location')
    if (!loc) return Promise.reject(new Error('No operation location'))
    setStatus('Processing on Azure')
    return pollAzure(loc, key, 1000, 30)
  }).then(function (json) {
    var result = json.analyzeResult || {}
    var readResults = result.readResults || []
    var lines = []
    for (var i = 0; i < readResults.length; i++) {
      var rr = readResults[i]
      var lns = rr.lines || []
      for (var j = 0; j < lns.length; j++) {
        var ln = lns[j]
        var conf = 0
        var words = ln.words || []
        if (words.length) {
          var sum = 0
          for (var k = 0; k < words.length; k++) { sum += words[k].confidence || 0 }
          conf = sum / words.length
        }
        lines.push({ text: ln.text || '', bbox: ln.boundingBox || null, confidence: conf })
      }
    }
    var text = lines.map(function (l) { return l.text }).join('\n')
    var styles = tagStyles(lines)
    var avgConf = avgConfidence(lines)
    return { engine: 'azure', language: 'auto', text: text, lines: lines, styles: styles, confidence: avgConf }
  })
}

function pollAzure(url, key, intervalMs, maxTries) {
  var tries = 0
  return new Promise(function (resolve, reject) {
    function step() {
      fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': key } }).then(function (r) { return r.json() }).then(function (j) {
        var s = j.status || j.statusCode || ''
        if (s && s.toLowerCase() === 'succeeded') { resolve(j) } else if (s && s.toLowerCase() === 'failed') { reject(new Error('Azure failed')) } else {
          tries++
          if (tries >= maxTries) { reject(new Error('Azure timeout')) } else { setTimeout(step, intervalMs) }
        }
      }).catch(function (e) { reject(e) })
    }
    step()
  })
}

function tagStyles(lines) {
  var heights = []
  for (var i = 0; i < lines.length; i++) {
    var b = lines[i].bbox
    if (!b) continue
    if (Array.isArray(b)) {
      var ys = []
      for (var j = 1; j < b.length; j += 2) ys.push(b[j])
      var h = Math.max.apply(null, ys) - Math.min.apply(null, ys)
      heights.push(h)
    } else if (b.y1 != null && b.y0 != null) {
      heights.push(Math.abs(b.y1 - b.y0))
    }
  }
  var med = median(heights)
  var styles = []
  for (var k = 0; k < lines.length; k++) {
    var t = lines[k].text || ''
    var b2 = lines[k].bbox
    var h2 = 0
    if (Array.isArray(b2)) {
      var ys2 = []
      for (var j2 = 1; j2 < b2.length; j2 += 2) ys2.push(b2[j2])
      h2 = Math.max.apply(null, ys2) - Math.min.apply(null, ys2)
    } else if (b2 && b2.y1 != null && b2.y0 != null) {
      h2 = Math.abs(b2.y1 - b2.y0)
    }
    var capsRatio = t ? (t.replace(/[^A-Za-z]/g, '').length ? t.replace(/[^A-Za-z]/g, '').split('').filter(function (c) { return c === c.toUpperCase() }).length / t.replace(/[^A-Za-z]/g, '').length : 0) : 0
    var isHeading = med ? h2 > med * 1.3 : false
    var label = isHeading ? 'heading' : 'normal'
    if (capsRatio > 0.8) label = label + '+allcaps'
    styles.push(label)
  }
  return styles
}

function median(arr) {
  if (!arr || !arr.length) return 0
  var s = arr.slice().sort(function (a, b) { return a - b })
  var mid = Math.floor(s.length / 2)
  if (s.length % 2) return s[mid]
  return (s[mid - 1] + s[mid]) / 2
}

function avgConfidence(lines) {
  if (!lines || !lines.length) return 0
  var sum = 0
  var cnt = 0
  for (var i = 0; i < lines.length; i++) {
    if (typeof lines[i].confidence === 'number') { sum += lines[i].confidence; cnt++ }
  }
  return cnt ? Math.round((sum / cnt) * 100) / 100 : 0
}

function parseMapping(json) {
  var t = (json || '').trim()
  if (!t) return {}
  try { return JSON.parse(t) } catch (e) { return {} }
}

function applyMapping(map, lines, text) {
  var out = {}
  var largestIdx = -1
  var largestH = 0
  for (var i = 0; i < lines.length; i++) {
    var b = lines[i].bbox
    var h = 0
    if (Array.isArray(b)) {
      var ys = []
      for (var j = 1; j < b.length; j += 2) ys.push(b[j])
      h = Math.max.apply(null, ys) - Math.min.apply(null, ys)
    } else if (b && b.y1 != null && b.y0 != null) {
      h = Math.abs(b.y1 - b.y0)
    }
    if (h > largestH) { largestH = h; largestIdx = i }
  }
  var keys = Object.keys(map)
  for (var k = 0; k < keys.length; k++) {
    var name = keys[k]
    var cfg = map[name] || {}
    var val = ''
    if (cfg.strategy === 'largest_line' && largestIdx >= 0) val = lines[largestIdx].text || ''
    if (!val && cfg.pattern) {
      try {
        var m = new RegExp(cfg.pattern, 'i').exec(text)
        if (m && m[0]) val = m[0]
      } catch (e) {}
    }
    out[name] = val || ''
  }
  return out
}

function handleResult(res) {
  var text = res.text || ''
  var notes = toNotes(text)
  output.value = notes
  copyBtn.disabled = notes.length === 0
  var map = parseMapping(mapping.value)
  var fields = applyMapping(map, res.lines || [], text)
  var keys = Object.keys(fields)
  var buf = []
  for (var i = 0; i < keys.length; i++) { buf.push(keys[i] + ': ' + fields[keys[i]]) }
  fieldsEl.textContent = buf.join('\n')
  confidenceEl.textContent = res.confidence ? ('Confidence: ' + Math.round(res.confidence * 100) / 100) : ''
  var payload = JSON.stringify({ engine: res.engine, language: res.language, confidence: res.confidence, text: text, lines: res.lines, styles: res.styles, fields: fields })
  downloadJsonBtn.dataset.payload = payload
  downloadJsonBtn.disabled = false
  downloadMdBtn.disabled = notes.length === 0
  setStatus('Done')
}
