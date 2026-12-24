(() => {
  'use strict';
  const desks = {
    restaurant: {examples: ['What does a classic burger cost?', 'Do you cater for a team lunch?'], team: 'the kitchen', next: 'Review the food enquiry with the kitchen.'},
    retail: {examples: ['Do you have notebooks?', 'Is the desk lamp available?'], team: 'the shop team', next: 'Review the product enquiry and availability.'},
    auto_parts: {examples: ['Will an oil filter fit my Corolla?', 'Do you have brake pads?'], team: 'the parts desk', next: 'Verify the exact vehicle and part before offering a match.'},
    dental: {examples: ['I’d like to come in for a cleaning.', 'Can I move my appointment?'], team: 'reception', next: 'Review the appointment request before offering a time.'},
    legal: {examples: ['I’m opening a small business. Can I talk to someone?', 'I have a question about a lease.'], team: 'the intake team', next: 'Review the enquiry and complete intake before offering a consultation.'}
  };
  const controls = id => document.getElementById(id);
  // The guided routes use the same wording for playback and the transcript.
  const lines = {
    restaurant: 'Thanks for calling Meridian Kitchen. How can I help you today?',
    retail: 'Thanks for calling Meridian Retail. How can I help you today?',
    parts: 'Thanks for calling Meridian Auto Parts. How can I help you today?',
    dental: 'Thanks for calling Meridian Dental. How can I help you today?',
    legal: 'Thanks for calling Meridian Legal. How can I help you today?',
    burger: 'Our classic burger is $12.00.',
    lunch: 'The kitchen can help you plan a menu for your team.',
    notebook: 'Yes, we have notebooks for $6.50 each.',
    lamp: 'I’m sorry, the desk lamp is out of stock right now.',
    oil: 'We have oil filters for $12.00.',
    brakes: 'We have front brake pad sets for $65.00.',
    fit: 'To check the fit, we’ll need the year, make, model and engine.',
    clean: 'Of course. Reception can check which times are available for a cleaning.',
    move: 'Certainly. Reception can help you find another time for your visit.',
    business: 'I can ask our intake team who’s available to discuss your new business.',
    lease: 'I can pass your question about the lease to our intake team.',
    general: 'Let me make a note so the team can look into that.',
    pref: 'Would you like a follow-up, or are you just checking?',
    yes: 'I’ll include your follow-up preference. Shall I save these notes?',
    no: 'No callback requested. Shall I save these notes?',
    change: 'Of course. What should the team know instead?',
    saved: 'Thank you. I’ve saved the call notes in the demo workspace.',
  };
  function recordings(text) {
    const keys = [];
    let rest = text;
    while (rest) {
      const key = Object.keys(lines).find(k => rest === lines[k] || rest.startsWith(lines[k] + ' '));
      if (!key) return [];
      keys.push(key);
      rest = rest.slice(lines[key].length).trim();
    }
    return keys;
  }
  function productReply(products, request) {
    const words = value => value.toLowerCase().match(/[a-z0-9]+/g) || [];
    const stems = value => words(value).filter(w => w.length > 2).map(w => w.replace(/s$/, ''));
    const wanted = new Set(stems(request));
    const ranked = products.map(p => ({p, score: stems(p.name).filter(w => wanted.has(w)).length}))
      .filter(match => match.score).sort((a, b) => b.score - a.score);
    if (!ranked.length) return '';
    return ranked.filter(m => m.score === ranked[0].score).slice(0, 2).map(({p}) => {
      if (!p.active || !p.stock) {
        if (p.name === 'LED desk lamp' && !p.stock) return lines.lamp;
        return p.name + ' is currently unavailable in our sample stock.';
      }
      // Stock and pricing can change during a demo. Never play a stale price.
      if (p.name === 'Classic burger' && p.priceCents === 1200) return lines.burger;
      if (p.name === 'Everyday notebook' && p.priceCents === 650) return lines.notebook;
      if (p.name === 'Oil filter' && p.priceCents === 1200) return lines.oil;
      if (p.name === 'Front brake pad set' && p.priceCents === 6500) return lines.brakes;
      const price = new Intl.NumberFormat('en-BS', {style:'currency', currency:'BSD', currencyDisplay:'narrowSymbol'}).format(p.priceCents / 100);
      return p.name + ' is available for ' + price + '.';
    }).join(' ');
  }
  function firstAnswer(business, request) {
    const stock = productReply(business.products, request);
    if (business.key === 'auto_parts') return (stock ? stock + ' ' : '') + lines.fit;
    if (business.key === 'restaurant' && /cater|team lunch|group/i.test(request)) return lines.lunch;
    if (business.key === 'dental') {
      if (/reschedule|move|change/i.test(request)) return lines.move;
      if (/cleaning/i.test(request)) return lines.clean;
      return lines.general;
    }
    if (business.key === 'legal') return /lease/i.test(request) ? lines.lease : /business|company/i.test(request) ? lines.business : lines.general;
    return stock || lines.general;
  }
  const declinesContact = text => /\b(?:no|without|skip|avoid|don['’]?t (?:want|need)|do not (?:want|need)) (?:a |any )?(?:call(?:[ -]?back)?s?|follow[- ]?up|contact)\b|\b(?:no need to|do not|don['’]?t|never|please stop) (?:call|contact|ring|follow[ -]?up|phone)\b|\b(?:just|only) (?:checking|asking|looking|browsing|information)\b|information only/i.test(text);
  const declinesReply = text => declinesContact(text) || /^(?:no|nope|nah|not now|i['’]?m (?:good|fine))(?:[,\s]+(?:thanks|thank you|please|i['’]?m (?:good|fine)))?[.!?\s]*$/i.test(text);
  function bind({business, save, openRecord}) {
    const dialog = controls('call-dialog');
    const log = controls('call-log');
    const form = controls('call-form');
    const input = controls('call-reply');
    const choices = controls('call-choices');
    const notice = controls('call-notice');
    const microphone = controls('call-mic');
    const sound = controls('call-audio');
    const replay = controls('call-replay');
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const synth = window.speechSynthesis;
    // Browsers may return an empty list until the installed voices have loaded.
    let localVoice;
    function loadVoice() {
      const voices = (synth?.getVoices?.() || []).filter(v => v.localService && /^en\b/i.test(v.lang));
      localVoice = voices.find(v => v.default) || voices.find(v => v.lang === 'en-US') || voices[0];
    }
    loadVoice();
    synth?.addEventListener?.('voiceschanged', loadVoice);
    const policy = document.permissionsPolicy || document.featurePolicy;
    const player = typeof window.Audio === 'function' ? new Audio() : null;
    const hasVoice = !!player || (!!synth && !!window.SpeechSynthesisUtterance);
    let speaker = hasVoice, playback = 0;
    let recognition, utterance, call, speechTimer;
    function clearSpeech() {
      clearTimeout(speechTimer);
      if (utterance) utterance.onstart = utterance.onerror = utterance.onend = null;
      utterance = null;
      replay.textContent = 'Replay';
    }
    function stopSpeaking() {
      ++playback;
      if (player) {
        player.onended = player.onerror = null;
        player.pause();
      }
      const speaking = !!utterance;
      clearSpeech();
      if (speaking) synth.cancel();
    }
    function stopListening() {
      if (!recognition) return;
      const previous = recognition;
      recognition = null;
      previous.onresult = previous.onerror = previous.onend = null;
      try { previous.abort(); } catch { /* A browser may have already ended this session. */ }
      microphone.textContent = 'Dictate a reply';
    }
    function speak(text) {
      stopSpeaking();
      if (!speaker || !dialog.open) return;
      const clips = recordings(text);
      if (!player || !clips.length) { deviceVoice(text); return; }
      function playNext() {
        const key = clips.shift();
        if (!key) { stopSpeaking(); return; }
        const ticket = ++playback;
        const fallback = () => {
          if (ticket !== playback) return;
          stopSpeaking();
          deviceVoice([key, ...clips].map(k => lines[k]).join(' '));
        };
        player.onended = () => { if (ticket === playback) playNext(); };
        player.onerror = fallback;
        player.src = '/demo/speech/' + key + '.mp3';
        replay.textContent = 'Stop';
        speechTimer = setTimeout(fallback, 7000);
        player.play().then(() => { if (ticket === playback) clearTimeout(speechTimer); }).catch(fallback);
      }
      playNext();
    }
    function deviceVoice(text) {
      if (!synth || !window.SpeechSynthesisUtterance) {
        notice.textContent = 'You can follow this reply in the transcript.';
        return;
      }
      try {
        utterance = new SpeechSynthesisUtterance(text);
        if (localVoice) utterance.voice = localVoice;
        utterance.lang = localVoice?.lang || 'en-US';
        utterance.rate = 0.98;
        const started = performance.now();
        utterance.onstart = () => {
          clearTimeout(speechTimer);
          replay.textContent = 'Stop';
          notice.textContent = '';
        };
        utterance.onend = () => {
          clearSpeech();
          if (performance.now() - started < 350 && dialog.open) notice.textContent = 'Audio ended early. Try Replay or follow the transcript.';
        };
        utterance.onerror = () => {
          clearSpeech();
          if (dialog.open) notice.textContent = 'Audio is unavailable. Try Replay or follow the transcript.';
        };
        speechTimer = setTimeout(() => {
          stopSpeaking();
          if (dialog.open) notice.textContent = 'Audio didn’t start. Try Replay or follow the transcript.';
        }, 7000);
        synth.speak(utterance);
      } catch { clearSpeech(); notice.textContent = 'Follow the written transcript on this device.'; }
    }
    function turn(role, text) {
      call.turns.push({role, text});
      const line = document.createElement('li');
      line.dataset.role = role;
      const who = document.createElement('strong');
      who.textContent = role === 'agent' ? call.business.name : 'You';
      line.append(who, document.createTextNode(text));
      log.append(line);
      log.scrollTop = log.scrollHeight;
      if (role === 'agent') speak(text);
    }
    function options(labels) {
      choices.replaceChildren();
      for (const label of labels) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        if (label === 'Save call to workspace') button.dataset.save = '';
        button.addEventListener('click', () => respond(label));
        choices.append(button);
      }
      form.hidden = call.stage === 'saved' || call.stage === 'review';
      controls('call-review').hidden = call.stage !== 'review';
      // Showing the notes shortens the transcript, especially on a phone.
      log.scrollTop = log.scrollHeight;
    }
    function showReview(answer = '') {
      call.stage = 'review';
      controls('call-summary').textContent = call.request;
      controls('call-preference').textContent = call.informationOnly ? 'No callback requested' : call.preference;
      turn('agent', (answer ? answer + ' ' : '') + (call.informationOnly ? lines.no : lines.yes));
      options(['Save call to workspace', 'Change my request', 'Change my preference']);
      choices.firstElementChild.focus();
    }
    function askPreference() {
      call.stage = 'preference';
      turn('agent', lines.pref);
      options(['A follow-up tomorrow morning, please.', 'Just checking. No callback.']);
    }
    function respond(raw) {
      if (!call || !dialog.open) return;
      const text = raw.trim().slice(0, 280);
      if (!text) { notice.textContent = 'Type a reply or choose an example.'; return; }
      stopListening(); stopSpeaking(); notice.textContent = ''; input.value = '';
      if (call.stage === 'saved') {
        const id = call.record;
        dialog.close();
        openRecord(id);
        return;
      }
      if (call.stage === 'review') {
        if (text === 'Save call to workspace') {
          turn('caller', 'Yes, that’s right.');
          turn('agent', lines.saved);
          call.stage = 'saved';
          call.record = save(call);
          options(['Open team record']);
          controls('end-call').textContent = 'Close';
          choices.firstElementChild.focus();
        } else if (text === 'Change my request') {
          turn('caller', 'I’d like to change my request.');
          turn('agent', lines.change);
          call.stage = 'request';
          options(call.desk.examples);
        } else {
          turn('caller', 'I’d like to change my preference.'); askPreference();
        }
        return;
      }
      turn('caller', text);
      if (call.stage === 'request') {
        call.request = text;
        call.subject = text.length > 65 ? text.slice(0, 62).trimEnd() + '…' : text;
        const first = firstAnswer(call.business, text);
        const info = declinesContact(text);
        if (info) {
          call.preference = 'No callback requested'; call.informationOnly = true;
          call.nextAction = 'Information only. No callback requested.';
          showReview(first);
        } else if (call.preference) {
          showReview(first);
        } else {
          call.stage = 'preference';
          turn('agent', first + ' ' + lines.pref);
          options(['A follow-up tomorrow morning, please.', 'Just checking. No callback.']);
        }
      } else {
        call.informationOnly = declinesReply(text);
        call.preference = text;
        call.nextAction = call.informationOnly ? 'Information only. No callback requested.' : call.desk.next + ' Follow the caller’s stated preference.';
        showReview();
      }
      if (!form.hidden && window.matchMedia('(pointer: fine)').matches) input.focus({preventScroll:true});
    }
    controls('start-call').addEventListener('click', () => {
      const desk = business();
      call = {business:desk, desk:desks[desk.key], subject:desk.name, stage:'request', turns:[]};
      log.replaceChildren(); input.value = ''; notice.textContent = '';
      controls('call-name').textContent = desk.name; controls('end-call').textContent = 'End call';
      const canDictate = !!Recognition && window.isSecureContext && (!policy?.allowsFeature || policy.allowsFeature('microphone'));
      microphone.hidden = !canDictate;
      controls('call-mic-note').hidden = !canDictate;
      sound.hidden = !hasVoice;
      replay.hidden = !speaker;
      if (sound.hidden) notice.textContent = 'This browser supports the text version. Choose an example or type a reply.';
      sound.textContent = speaker ? 'Voice on' : 'Voice off'; sound.setAttribute('aria-pressed', String(speaker));
      dialog.showModal();
      options(call.desk.examples);
      turn('agent', 'Thanks for calling ' + desk.name + '. How can I help you today?');
    });
    form.addEventListener('submit', event => {event.preventDefault(); respond(input.value);});
    controls('end-call').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {if (!dialog.open) {stopListening(); stopSpeaking(); call = null;}});
    window.addEventListener('pagehide', () => { stopListening(); stopSpeaking(); if (dialog.open) dialog.close(); });
    const replayLast = () => {
      if (!call || !dialog.open) return;
      stopListening(); notice.textContent = '';
      speak(call.turns.filter(t => t.role === 'agent').at(-1).text);
    };
    replay.addEventListener('click', () => {
      if (utterance || player?.onended) stopSpeaking();
      else replayLast();
    });
    sound.addEventListener('click', () => {
      speaker = !speaker;
      sound.textContent = speaker ? 'Voice on' : 'Voice off';
      sound.setAttribute('aria-pressed', String(speaker));
      replay.hidden = !speaker;
      if (speaker) replayLast();
      else {stopSpeaking(); if (!recognition) notice.textContent = '';}
    });
    microphone.addEventListener('click', () => {
      if (recognition) {stopListening(); notice.textContent = 'Dictation stopped.'; return;}
      stopSpeaking();
      try {
        const session = new Recognition();
        recognition = session; session.lang = 'en-US'; session.continuous = false; session.interimResults = false;
        session.onresult = event => {
          if (recognition !== session || !dialog.open) return;
          input.value = event.results[0][0].transcript.slice(0, 280);
          notice.textContent = 'Review your words, then choose Send.'; input.focus();
        };
        session.onerror = () => {if (recognition === session) notice.textContent = 'Dictation is unavailable. Type a reply or choose an example.';};
        session.onend = () => {
          if (recognition !== session) return;
          recognition = null; microphone.textContent = 'Dictate a reply';
          if (notice.textContent === 'Listening for your reply…') notice.textContent = 'No speech detected. Try again or type a reply.';
        };
        microphone.textContent = 'Stop dictation'; notice.textContent = 'Listening for your reply…'; session.start();
      } catch {stopListening(); notice.textContent = 'Type a reply or choose an example.';}
    });
    controls('call-preview').hidden = false;
  }
  window.MeridianCallDemo = {bind};
})();
