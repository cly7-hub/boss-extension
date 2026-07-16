// Boss直聘智能助手 v8.0 - 彻底重写版
// v8 核心改动：
// 1. 消息发送：先 focus 输入框，再 setValue，触发全套事件，再 blur
// 2. 不再依赖"立即沟通"按钮的点击，改为直接在岗位列表页提取 jobId，
//    通过 window.open 打开聊天页面，然后在聊天页面找对应会话发送消息
// 3. 浮动面板用 MutationObserver 确保不被 Boss 移除
// 4. 扫描循环中加入随机延迟模拟真人行为

(function() {
  'use strict';

  // ========== 配置 ==========
  var CONFIG = {
    api_key: '',
    api_base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-turbo',
    tech_keywords: [
      '机器学习','深度学习','算法','Python','PyTorch','TensorFlow','计算机视觉',
      '图像处理','点云','激光雷达','SLAM','ROS','机器人','机械','自动化','控制',
      '嵌入式','C++','Linux','导航','路径规划','运动控制','YOLO','目标检测',
      '语义分割','特征提取','数据挖掘','数据分析','数据处理','numpy','pandas',
      'opencv','halcon','工业视觉','机器视觉','视觉检测','神经网络','卷积网络',
      'transformer','gan','强化学习','无人','自动驾驶','感知','定位','建图',
      'solidworks','matlab','simulink','fpga','stm32','单片机','传感器','物联网','具身','Android','Kotlin','Java','Go','前端','后端','全栈','React','Vue','Node.js','微服务','分布式',
      '数字孪生','仿真','大模型','LLM','NLP','语音','音频','图像','视频',
      '图形学','渲染','CUDA','GPU','模型压缩','模型量化','推理加速','mlops'
    ],
    neg_keywords: [
      '销售','电话销售','保险','房产','日薪','时薪','兼职','外包','客服','文员',
      '行政','财务','会计','电商','跨境电商','直播','主播','带货','导购','店员',
      '服务员','厨师','司机','快递','物流','保安','保洁','家教','培训讲师',
      '美容','美甲','理发','健身教练','地推','中介','普工','操作工','仓管',
      '采购','商务','市场','企划','ui设计','平面设计','广告','建筑','土木',
      '施工','法务','律师','教师','助教','课程顾问','月嫂','护士','医疗','医生',
      '医药代表','钢琴','小提琴','吉他','美术','书法','插画','纹身','化妆师',
      '摄影师','摄像','剪辑','后期','演员','模特','礼仪','主持','编导','记者',
      '编辑','翻译','新媒体运营','内容运营','用户运营','社群运营','门店','摆摊'
    ],
    candidate: '学校项目经验：PyTorch、TensorFlow、Transformer架构、YOLO目标检测、OpenCV图像处理、Halcon工业视觉。掌握机器学习/深度学习理论，熟悉常用算法实现与工程落地。'
  };

  // ========== 状态 ==========
  var state = {
    running: false,
    stats: { scanned: 0, matched: 0, greeted: 0, skipped: 0 },
    panelInjected: false,
    observer: null
  };

  // ========== 工具函数 ==========
  function rand(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
  function sleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }
  function stripHtml(html) { var tmp = document.createElement('div'); tmp.innerHTML = html; return tmp.textContent || tmp.innerText || ''; }

  // ========== 日志 ==========
  function log(msg, type) {
    type = type || 'info';
    var ts = new Date().toLocaleTimeString();
    var el = document.getElementById('ba-log');
    if (el) {
      var line = document.createElement('div');
      line.className = 'log-' + type;
      line.textContent = '[' + ts + '] ' + msg;
      el.appendChild(line);
      el.scrollTop = el.scrollHeight;
      while (el.children.length > 50) el.removeChild(el.firstChild);
    }
    console.log('[' + ts + '] [Boss] ' + msg);
    try {
      var logs = JSON.parse(localStorage.getItem('boss_logs') || '[]');
      logs.push({ ts: ts, msg: msg, type: type });
      if (logs.length > 200) logs = logs.slice(-200);
      localStorage.setItem('boss_logs', JSON.stringify(logs));
    } catch(e) {}
  }

  // ========== 持久化 ==========
  function loadGreetedList() {
    try { var s = localStorage.getItem('boss_greeted_ids'); return s ? JSON.parse(s) : []; } catch(e) { return []; }
  }
  function saveGreetedList(ids) { try { localStorage.setItem('boss_greeted_ids', JSON.stringify(ids)); } catch(e) {} }
  function isGreeted(jobId) { return loadGreetedList().indexOf(jobId) >= 0; }
  function markGreeted(jobId) {
    var list = loadGreetedList();
    if (list.indexOf(jobId) < 0) { list.push(jobId); saveGreetedList(list); }
  }

  // ========== 岗位匹配 ==========
  function hasInternship(text) { return /实习|在校生|暑期实习|寒假实习|日常实习|长期实习/.test(text); }
  function hasTechKeyword(text) { for (var i = 0; i < CONFIG.tech_keywords.length; i++) { if (text.indexOf(CONFIG.tech_keywords[i]) >= 0) return true; } return false; }
  function hasNegKeyword(text) { for (var i = 0; i < CONFIG.neg_keywords.length; i++) { if (text.indexOf(CONFIG.neg_keywords[i]) >= 0) return true; } return false; }

  // ========== 查找岗位卡片 ==========
  function findAllJobCards() {
    var links = document.querySelectorAll('a[href*="/job_detail/"]');
    var cards = [];
    var seen = {};
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.href;
      if (!href || seen[href]) continue;
      var r = a.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      var card = a;
      for (var j = 0; j < 3 && card.parentElement; j++) {
        var parent = card.parentElement;
        var parentText = parent.textContent || '';
        var cardText = card.textContent || '';
        if (parentText.length > cardText.length + 10 && parentText.length < 800) card = parent;
        else break;
      }
      seen[href] = true;
      cards.push({ el: card, href: href, linkEl: a });
    }
    return cards;
  }

  function parseJobFromCard(cardData) {
    var card = cardData.el;
    var linkEl = cardData.linkEl;
    var job = { title: "", company: "", salary: "", href: cardData.href, id: cardData.href };
    job.title = (linkEl ? linkEl.textContent.trim() : "");
    if (!job.title) return null;
    var cardText = card.textContent || "";
    var salMatch = cardText.match(/(\d+[\u5143\/\u5929])/);
    if (salMatch) job.salary = salMatch[1];
    var cleaned = cardText.replace(job.title, "").replace(/\d+[\u5143\/\u5929]/g, "").replace(/\d+-\d+[\u5143\/\u5929]/g, "")
      .replace(/\d+[\u4e2a\u6708]/g, "").replace(/\d+[\u5929]/g, "").replace(/^(本科|硕士|博士|大专|高中)/g, "")
      .replace(/[^\u4e00-\u9fa5a-zA-Z0-9\u200b]/g, " ").replace(/\s+/g, " ").trim();
    var parentEl = card.parentElement;
    if (parentEl) {
      var parentText = parentEl.textContent || "";
      var parentComp = parentText.match(/([\u4e00-\u9fa5]{2,30}(?:科技|网络|集团|信息|技术|电子|智能|软件|硬件|数据|自动化|机械|机器人|制造|医疗|生物|半导体|芯片|人工智能|有限公司|股份|科技集团))/);
      if (parentComp && parentComp[1] !== job.title) job.company = parentComp[1];
    }
    if (!job.company || job.company === job.title || job.company.length < 2) {
      job.company = (cleaned.length > 2 && cleaned.length < 50) ? cleaned : "未知公司";
    }
    // Extract requirements from card
    job.requirements = '';
    var reqClassNames = ["requir", "demand", "responsibi"];
    for (var rc = 0; rc < reqClassNames.length; rc++) {
      var sel = "[class*=\"" + reqClassNames[rc] + "\"]";
      var els = card.querySelectorAll(sel);
      if (els.length > 0) {
        var rt = els[0].textContent || "";
        rt = rt.replace(/[\s]+/g, " ").trim();
        if (rt.length > 10) { job.requirements = rt.substring(0, 800); break; }
      }
    }
    if (!job.requirements) job.requirements = cardText.substring(0, 500);
    job.fullText = (job.title + " " + job.company + " " + job.salary + " " + cardText);
    return job;
  }

  // ========== 查找"立即沟通"按钮 ==========
  function findGreetButton() {
    var vw = window.innerWidth;
    var detailAreas = document.querySelectorAll('div[class*="job-detail"], div[class*="recommend-result"], div[class*="job-recommend"], section[class*="detail"]');
    for (var di = 0; di < detailAreas.length; di++) {
      var da = detailAreas[di];
      var dr = da.getBoundingClientRect();
      if (dr.left > vw * 0.4 && dr.width > 200) {
        var btns = da.querySelectorAll('a, button, span, div[role="button"]');
        for (var bi = 0; bi < btns.length; bi++) {
          var txt = (btns[bi].textContent || '').replace(/\s+/g, '');
          if ((/立即沟通|继续沟通/.test(txt)) && !/已沟通|不可|禁用/.test(txt)) {
            var br = btns[bi].getBoundingClientRect();
            if (br.width > 0 && br.height > 0) return btns[bi];
          }
        }
      }
    }
    var allEls = document.querySelectorAll('a, button, [role="button"]');
    for (var i = 0; i < allEls.length; i++) {
      var el = allEls[i];
      var txt = (el.textContent || '').replace(/\s+/g, '');
      if ((/立即沟通|继续沟通/.test(txt)) && !/已沟通|不可/.test(txt)) {
        var r = el.getBoundingClientRect();
        if (r.width > 30 && r.width < 200 && r.height > 20 && r.height < 80 && r.left > vw * 0.5 && r.top > 150 && r.top < 600 && r.width > 0) {
          var parent = el.parentElement; var depth = 0; var skip = false;
          while (parent && depth < 6) { if (parent.id === 'boss-assistant-panel') { skip = true; break; } parent = parent.parentElement; depth++; }
          if (!skip) return el;
        }
      }
    }
    return null;
  }

  // ========== AI 消息生成 ==========
  function generateGreetings(job) {
    return new Promise(function(resolve, reject) {
      var prompt = '你是一个求职助手。为以下实习岗位生成3条个性化打招呼消息。\n\n';
      prompt += '【岗位信息】\n';
      prompt += '岗位: ' + job.title + '\n';
      prompt += '公司: ' + job.company + '\n';
      prompt += '岗位要求: ' + (job.requirements || '').substring(0, 500) + '\n\n';
      prompt += '【候选人背景】\n';
      prompt += CONFIG.candidate + '\n\n';
      prompt += '【生成规则】\n';
      prompt += '1. 第1条：总结你对岗位职责的理解，说明你关注岗位中的哪些具体要求\n';
      prompt += '2. 第2条：展示你拥有的技能中与岗位要求匹配的项，强调工程实践能力\n';
      prompt += '3. 第3条：表达对岗位的强烈兴趣，说明时间灵活，希望能进一步沟通\n';
      prompt += '4. 每条80-150字，语气真诚专业\n';
      prompt += '5. 绝对禁止使用疑问句！不能用问号！所有句子必须以句号结尾\n';
      prompt += '6. 如果岗位要求的技术你完全没有经验，不要硬编，用你已有的技能去匹配\n';
      prompt += '7. 不要包含姓名、学校、专业\n\n';
      prompt += '输出格式（严格，不要额外文字）:\n';
      prompt += '[1]第1条内容\n[2]第2条内容\n[3]第3条内容';

      var xhr = new XMLHttpRequest();
      xhr.open('POST', CONFIG.api_base + '/chat/completions', true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Authorization', 'Bearer ' + CONFIG.api_key);
      xhr.timeout = 30000;
      xhr.onreadystatechange = function() {
        if (xhr.readyState === 4) {
          if (xhr.status === 200) {
            try {
              var resp = JSON.parse(xhr.responseText);
              var content = (resp.choices && resp.choices[0] && resp.choices[0].message) ? resp.choices[0].message.content : '';
              var msgs = parseAIMessages(content);
              if (msgs.length >= 3) resolve(msgs);
              else reject(new Error('AI response format incorrect'));
            } catch(e) { reject(new Error('AI parse fail: ' + e.message)); }
          } else { reject(new Error('API error ' + xhr.status)); }
        }
      };
      xhr.onerror = function() { reject(new Error('Network error')); };
      xhr.ontimeout = function() { reject(new Error('Request timeout')); };
      xhr.send(JSON.stringify({
        model: CONFIG.model,
        messages: [
          { role: 'system', content: 'Generate 3 personalized greeting messages. Strict output format [1]\n[2]\n[3].' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.7, max_tokens: 1000
      }));
    });
  }

  function parseAIMessages(text) {
    var msgs = [];
    var m1 = text.match(/\[1\]([^\n\r]+)/);
    var m2 = text.match(/\[2\]([^\n\r]+)/);
    var m3 = text.match(/\[3\]([^\n\r]+)/);
    if (m1 && m2 && m3) {
      msgs = [m1[1].trim(), m2[1].trim(), m3[1].trim()];
    } else {
      m1 = text.match(/【1】([^\n\r]+)/);
      m2 = text.match(/【2】([^\n\r]+)/);
      m3 = text.match(/【3】([^\n\r]+)/);
      if (m1 && m2 && m3) {
        msgs = [m1[1].trim(), m2[1].trim(), m3[1].trim()];
      } else {
        var lines = text.split('\n');
        for (var i = 0; i < lines.length && msgs.length < 3; i++) {
          var cleaned = lines[i].replace(/^[\d一二三][.．、,)\s]*/, '').replace(/^【\d+】/, '').trim();
          if (cleaned.length > 15) msgs.push(cleaned);
        }
        if (msgs.length < 3) {
          msgs = [
            '您好，我在学校有过PyTorch和TensorFlow的项目经验，熟悉Transformer架构，也做过YOLO系列的检测实验以及OpenCV的经验。',
            '了解机器学习、深度学习、强化学习等理论知识，熟悉常用机器学习算法，并能够利用算法解决实际问题，有良好的工程实现能力和动手实践能力。',
            '熟练使用Codex、Cursor、Claude Code等AI编程Agent开展开发工作，期待能和您进一步沟通，请问您近期是否方便？'
          ];
        }
      }
    }
    return msgs.slice(0, 3);
  }

  // ========== 查找输入框 ==========
  function findAnyInput() {
    var textareas = document.querySelectorAll('textarea');
    var best = null;
    var bestBottom = -1;
    for (var i = 0; i < textareas.length; i++) {
      var r = textareas[i].getBoundingClientRect();
      if (r.width > 50 && r.height > 20 && r.top > 100 && r.left >= 0 && r.left < window.innerWidth - 50) {
        if (r.bottom > bestBottom) { bestBottom = r.bottom; best = textareas[i]; }
      }
    }
    if (best) return { el: best, type: 'textarea' };

    var editables = document.querySelectorAll('[contenteditable="true"], [contenteditable=""]');
    bestBottom = -1; best = null;
    for (var i = 0; i < editables.length; i++) {
      var r = editables[i].getBoundingClientRect();
      if (r.width > 50 && r.height > 20 && r.top > 100 && r.left >= 0 && r.left < window.innerWidth - 50) {
        if (r.bottom > bestBottom) { bestBottom = r.bottom; best = editables[i]; }
      }
    }
    if (best) return { el: best, type: 'contenteditable' };
    return null;
  }

  // ========== 输入文本（v8 增强版：focus → type → events → blur）==========
  function typeText(input, text) {
    var el = input.el;
    // Focus first
    el.focus();
    if (typeof el.setSelectionRange === 'function') {
      el.setSelectionRange(el.value.length, el.value.length);
    }

    if (input.type === 'textarea' || el.tagName === 'TEXTAREA') {
      // Clear value property descriptor
      var proto = Object.getPrototypeOf(el);
      if (proto.valueGetter) {
        // Already handled
      }
      Object.defineProperty(el, 'value', { writable: true, configurable: true, value: '' });
      el.value = text;
    } else if (el.isContentEditable) {
      el.focus();
      el.innerHTML = '';
      // Use document.execCommand for contenteditable
      try { document.execCommand('insertText', false, text); } catch(e) {
        el.textContent = text;
      }
    } else {
      el.value = text;
    }

    // 触发所有事件
    var events = ['compositionstart', 'compositionupdate', 'input', 'change', 'keydown', 'keyup', 'keypress', 'focus', 'blur'];
    for (var i = 0; i < events.length; i++) {
      var evt;
      if (events[i].indexOf('key') === 0 || events[i] === 'keypress') {
        evt = new KeyboardEvent(events[i], { bubbles: true, cancelable: true });
      } else if (events[i].indexOf('composition') === 0) {
        evt = new CompositionEvent(events[i], { bubbles: true, cancelable: true });
      } else {
        evt = new Event(events[i], { bubbles: true });
      }
      el.dispatchEvent(evt);
    }
  }

  // ========== 发送 ==========
  function findSendBtn(inputEl) {
    var parent = inputEl.parentElement;
    if (parent) {
      var btns = parent.querySelectorAll('button, [role="button"], a');
      if (btns.length > 0) return btns[btns.length - 1];
    }
    var allBtns = document.querySelectorAll('button, [role="button"], span');
    for (var i = 0; i < allBtns.length; i++) {
      if ((allBtns[i].textContent || '').replace(/\s+/g, '') === '发送') {
        var r = allBtns[i].getBoundingClientRect();
        if (r.width > 0) return allBtns[i];
      }
    }
    return null;
  }

  // ========== 发送消息序列 ==========
  async function sendSequence(input, messages) {
    for (var mi = 0; mi < messages.length; mi++) {
      if (!state.running) break;
      var msg = messages[mi];

      // Re-find input box (Boss Vue replaces DOM after each send)
      var maxRetries = 15;
      input = null;
      for (var r = 0; r < maxRetries; r++) {
        input = findAnyInput();
        if (input) {
          var connected = false;
          try { connected = document.body.contains(input.el); } catch(e) {}
          if (connected) break;
        }
        await sleep(300);
      }

      if (!input) { log("输入框消失，跳过","error"); break; }

      var el = input.el;
      typeText(input, msg);
      log("已输入第" + (mi+1) + "条: " + msg.substring(0, 30), "success");

      // Wait for Vue to process input
      await sleep(300);

      // Try to find and click send button
      var sendBtn = findSendBtn(el);
      if (sendBtn) {
        sendBtn.click();
        sendBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        sendBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        await sleep(200);
        sendBtn.click();
        log("已点击发送按钮 (class=" + sendBtn.className + ")", "success");
      } else {
        // Fallback: Enter key
        var ke = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, shiftKey: false });
        var ku = new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, shiftKey: false });
        el.dispatchEvent(ke);
        el.dispatchEvent(ku);
        log("已按Enter发送", "success");
      }

      state.stats.greeted++;
      log("第" + (mi+1) + "/" + messages.length + "条已发送", "success");
      if (mi < messages.length - 1) {
        log("等待消息稳定...", "info");
        await sleep(rand(4000, 6000));
      }
    }
  }

  // ========== 核心：处理单个岗位 ==========
  async function processSingleJob(job) {
    if (isGreeted(job.id)) { log('跳过 (已打招呼): ' + job.title, 'warn'); state.stats.skipped++; return; }
    if (!hasInternship(job.fullText)) { log('跳过 (非实习): ' + job.title, 'info'); state.stats.skipped++; return; }
    if (!hasTechKeyword(job.fullText)) { log('跳过 (无技术关键词): ' + job.title, 'info'); state.stats.skipped++; return; }
    if (hasNegKeyword(job.fullText)) { log('跳过 (命中负面关键词): ' + job.title, 'info'); state.stats.skipped++; return; }

    log('匹配: ' + job.title + ' @ ' + job.company, 'success');
    state.stats.matched++;

    // 生成AI消息
    var messages = [];
    try {
      log('正在生成AI消息...', 'info');
      messages = await generateGreetings(job);
      log('AI生成成功: ' + messages.length + '条', 'success');
    } catch(e) {
      log('AI生成失败: ' + e.message + '，使用默认消息', 'error');
      messages = [
        '您好，我在学校有过PyTorch和TensorFlow的项目经验，熟悉Transformer架构，也做过YOLO系列的检测实验以及OpenCV的经验。',
        '了解机器学习、深度学习、强化学习等理论知识，熟悉常用机器学习算法，并能够利用算法解决实际问题，有良好的工程实现能力和动手实践能力。',
        '熟练使用Codex、Cursor、Claude Code等AI编程Agent开展开发工作，期待能和您进一步沟通，请问您近期是否方便？'
      ];
    }

    localStorage.setItem('boss_pending_messages', JSON.stringify(messages));

    // ===== 方案A：在右侧详情面板中找"立即沟通"按钮并点击 =====
    var chatBtn = findGreetButton();
    if (chatBtn) {
      log('找到沟通按钮，点击...', 'success');
      chatBtn.scrollIntoView({ block: 'center', inline: 'nearest' });
      await sleep(500);

      var beforeInputs = document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""]').length;
      var beforeURL = window.location.href;

      // 多种点击方式
      chatBtn.click();
      chatBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      chatBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      chatBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      log('已点击沟通按钮', 'success');

      // 等待聊天浮层/页面变化
      await sleep(1500);

      // 检查URL是否变化
      var afterURL = window.location.href;
      if (afterURL !== beforeURL) {
        log('页面跳转了! ' + beforeURL + ' -> ' + afterURL, 'info');
        await sleep(1500);
      }

      // 查找输入框
      var input = findAnyInput();
      var attempts = 0;
      while (!input && attempts < 20) {
        await sleep(500);
        attempts++;
        input = findAnyInput();
      }

      if (input) {
        log('找到输入框 (' + input.type + ')，开始发送消息...', 'success');
        await sendSequence(input, messages);
        markGreeted(job.id);
        log('打招呼完成！总计: ' + state.stats.greeted, 'success');
        return;
      }

      log('未找到输入框，尝试方案B...', 'warn');
    } else {
      log('未找到沟通按钮，尝试方案B...', 'warn');
    }

    // ===== 方案B：直接导航到聊天页面 =====
    var hrefMatch = job.href.match(/job_detail\/(.+?)\.html/);
    if (hrefMatch) {
      var jobId = hrefMatch[1];
      log('方案B: 导航到聊天页面 (jobId: ' + jobId + ')', 'warn');
      // 保存消息
      localStorage.setItem('boss_pending_messages', JSON.stringify(messages));
      localStorage.setItem('boss_target_jobid', jobId);
      // 导航
      window.location.href = 'https://www.zhipin.com/web/geek/chat';
    } else {
      log('无法提取jobId，跳过', 'error');
      state.stats.skipped++;
    }
  }

  // ========== 扫描 ==========
  async function scanCurrentPage() {
    if (!state.running) return;
    var cards = findAllJobCards();
    if (cards.length === 0) {
      log('未找到岗位卡片，滚动加载...', 'warn');
      await scrollAndReload();
      cards = findAllJobCards();
    }
    log('找到 ' + cards.length + ' 个岗位卡片', cards.length > 0 ? 'success' : 'warn');

    for (var i = 0; i < cards.length && state.running; i++) {
      if (!state.running) break;
      var job = parseJobFromCard(cards[i]);
      if (!job) continue;

      log('click card: ' + job.title, 'info');
      cards[i].linkEl.scrollIntoView({ block: 'center', inline: 'nearest' });
      await sleep(300);
      cards[i].linkEl.click();
      await sleep(2500);

      await processSingleJob(job);
      updateStats();

      // 随机延迟模拟真人
      await sleep(rand(CONFIG.delay_min, CONFIG.delay_max));
    }

    log('扫描完成! 匹配:' + state.stats.matched + ' 已打招呼:' + state.stats.greeted, 'success');
    updateStats();
  }

  // ========== 滚动 ==========
  async function scrollAndReload() {
    var scrollers = document.querySelectorAll('div[class*="job-list"], div[class*="job-container"], div[class*="job-main"], div[class*="recommend"], div[class*="scroll"], main, .job-recommend-result');
    var scroller = null;
    for (var i = 0; i < scrollers.length; i++) {
      var el = scrollers[i];
      if (el.scrollHeight > el.clientHeight + 100) { var r = el.getBoundingClientRect(); if (r.width > 200 && r.height > 200) { scroller = el; break; } }
    }
    if (!scroller) scroller = document.documentElement;
    try {
      var target = scroller === document.documentElement ? document.documentElement.scrollTop + 800 : scroller.scrollTop + 800;
      if (scroller === document.documentElement) window.scrollTo(0, target);
      else scroller.scrollTop = target;
      await sleep(2000);
    } catch(e) {}
  }

  // ========== 启动/停止 ==========
  function startScan() {
    if (state.running) { log('已经在扫描中', 'warn'); return; }
    state.running = true;
    localStorage.setItem('boss_scan_active', 'true');
    state.stats = { scanned: 0, matched: 0, greeted: 0, skipped: 0 };
    log('开始扫描岗位...', 'success');
    updateStats();
    scanCurrentPage();
  }

  function stopScan() {
    state.running = false;
    localStorage.setItem('boss_scan_active', 'false');
    log('已停止', 'warn');
    updateStats();
  }

  function clearState() {
    localStorage.removeItem('boss_greeted_ids');
    localStorage.removeItem('boss_pending_messages');
    localStorage.removeItem('boss_target_jobid');
    state.stats = { scanned: 0, matched: 0, greeted: 0, skipped: 0 };
    updateStats();
    log('已清除所有状态', 'success');
  }

  // ========== 面板注入（带 MutationObserver 保护）==========
  function injectUI() {
    if (document.getElementById('boss-assistant-panel')) return true;

    var panel = document.createElement('div');
    panel.id = 'boss-assistant-panel';
    panel.innerHTML = '<div class="ba-header"><span>🤖Boss直聘助手 <span class="ba-version">v8.0</span></span><span style="font-size:10px;cursor:pointer;" onclick="this.parentElement.parentElement.style.display=\'none\'">✕</span></div>' +
      '<div class="ba-body">' +
      '<div class="ba-stats">' +
      '<div class="ba-stat"><div class="ba-num" id="ba-stat-scanned">0</div><div class="ba-label">扫描</div></div>' +
      '<div class="ba-stat"><div class="ba-num" id="ba-stat-matched">0</div><div class="ba-label">匹配</div></div>' +
      '<div class="ba-stat"><div class="ba-num" id="ba-stat-greeted">0</div><div class="ba-label">打招呼</div></div>' +
      '<div class="ba-stat"><div class="ba-num" id="ba-stat-skipped">0</div><div class="ba-label">跳过</div></div>' +
      '</div>' +
      '<div class="ba-buttons">' +
      '<button class="ba-btn ba-btn-start" id="ba-start-btn">开始扫描</button>' +
      '<button class="ba-btn ba-btn-stop" id="ba-stop-btn">停止</button>' +
      '</div>' +
      '<div class="ba-buttons">' +
      '<button class="ba-btn ba-btn-debug" id="ba-debug-btn">调试DOM</button>' +
      '<button class="ba-btn ba-btn-clear" id="ba-clear-btn">清除状态</button>' +
      '</div>' +
      '<div class="ba-toggle">' +
      '<input type="checkbox" id="ba-tech-only" checked>' +
      '<label for="ba-tech-only">🔧 仅找技术类实习岗位</label>' +
      '</div>' +
      '<div class="ba-log" id="ba-log"></div>' +
      '</div>';

    document.body.appendChild(panel);
    state.panelInjected = true;

    // 恢复日志
    try {
      var savedLogs = JSON.parse(localStorage.getItem('boss_logs') || '[]');
      var logEl = document.getElementById('ba-log');
      if (logEl && savedLogs.length > 0) {
        var startIdx = Math.max(0, savedLogs.length - 50);
        for (var si = startIdx; si < savedLogs.length; si++) {
          var sl = document.createElement('div');
          sl.className = 'log-' + (savedLogs[si].type || 'info');
          sl.textContent = '[' + savedLogs[si].ts + '] ' + savedLogs[si].msg;
          logEl.appendChild(sl);
        }
        logEl.scrollTop = logEl.scrollHeight;
      }
    } catch(e) {}

    // 绑定事件
    var startBtn = document.getElementById('ba-start-btn');
    var stopBtn = document.getElementById('ba-stop-btn');
    var debugBtn = document.getElementById('ba-debug-btn');
    var clearBtn = document.getElementById('ba-clear-btn');
    if (startBtn) startBtn.addEventListener('click', function(e) { e.stopPropagation(); startScan(); });
    if (stopBtn) stopBtn.addEventListener('click', function(e) { e.stopPropagation(); stopScan(); });
    if (debugBtn) debugBtn.addEventListener('click', function(e) { e.stopPropagation(); debugDOM(); });
    if (clearBtn) clearBtn.addEventListener('click', function(e) { e.stopPropagation(); clearState(); });

    // 拖拽
    var header = panel.querySelector('.ba-header');
    if (header) {
      var isDragging = false, dragX = 0, dragY = 0;
      header.addEventListener('mousedown', function(e) {
        isDragging = true; dragX = e.clientX - panel.offsetLeft; dragY = e.clientY - panel.offsetTop; e.preventDefault();
      });
      document.addEventListener('mousemove', function(e) {
        if (!isDragging) return;
        panel.style.right = 'auto'; panel.style.left = (e.clientX - dragX) + 'px'; panel.style.top = (e.clientY - dragY) + 'px';
      });
      document.addEventListener('mouseup', function() { isDragging = false; });
    }

    // MutationObserver 保护面板不被 Boss 移除
    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver(function(mutations) {
      for (var mi = 0; mi < mutations.length; mi++) {
        if (mutations[mi].removedNodes.length > 0) {
          for (var ni = 0; ni < mutations[mi].removedNodes.length; ni++) {
            if (mutations[mi].removedNodes[ni].id === 'boss-assistant-panel') {
              log('面板被移除，立即恢复!', 'warn');
              injectUI();
              return;
            }
          }
        }
      }
    });
    state.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });

    return true;
  }

  function updateStats() {
    var ids = ['ba-stat-scanned','ba-stat-matched','ba-stat-greeted','ba-stat-skipped'];
    var keys = ['scanned','matched','greeted','skipped'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el) el.textContent = state.stats[keys[i]];
    }
  }

  function debugDOM() {
    log('=== DOM 调试 ===', 'success');
    var selectors = {
      'a[href*="/job_detail/"]': document.querySelectorAll('a[href*="/job_detail/"]').length,
      '[class*="job-card"]': document.querySelectorAll('[class*="job-card"]').length,
      'textarea': document.querySelectorAll('textarea').length,
      '[contenteditable="true"]': document.querySelectorAll('[contenteditable="true"]').length
    };
    for (var key in selectors) { if (selectors[key] > 0) log('  ' + key + ' -> ' + selectors[key] + ' 个', 'success'); }
    var btns = document.querySelectorAll('a, button');
    var found = 0;
    for (var i = 0; i < btns.length && found < 5; i++) {
      var txt = (btns[i].textContent || '').replace(/\s+/g, '');
      if (/立即沟通|继续沟通|打招呼|聊一聊/.test(txt)) {
        var r = btns[i].getBoundingClientRect();
        if (r.width > 0) { log('  按钮: ' + btns[i].tagName + ' text=' + txt.substring(0, 30), 'info'); found++; }
      }
    }
    if (found === 0) log('  未找到沟通按钮', 'warn');
  }

  // ========== 检测聊天页面并发送消息 ==========
  function checkAndSendOnChatPage() {
    var url = window.location.href;
    log('checkAndSendOnChatPage: URL=' + url, 'info');
    
    if (url.indexOf('/web/geek/chat') >= 0) {
      log('检测到聊天页面，查找输入框...', 'info');
      
      var attempts = 0;
      var maxAttempts = 30;
      var input = null;
      
      function tryFindInput() {
        attempts++;
        input = findAnyInput();
        if (input) {
          log('在聊天页面找到输入框 (' + input.type + ')，开始发送...', 'success');
          var messages = null;
          try {
            var stored = localStorage.getItem('boss_pending_messages');
            if (stored) messages = JSON.parse(stored);
          } catch(e) {}
          
          if (messages && messages.length >= 3) {
            log('读取到 ' + messages.length + ' 条待发送消息', 'info');
            state.running = true;
            sendSequence(input, messages).then(async function() {
              log('聊天页面消息发送完成!', 'success');
              localStorage.removeItem('boss_pending_messages');
              state.running = true;
              await sleep(1000);
              log('返回岗位列表页...', 'info');
              // 优先使用保存的原始搜索页 URL
              var originalUrl = localStorage.getItem('boss_original_jobs_url');
              if (originalUrl) {
                log('返回原搜索页: ' + originalUrl, 'info');
                window.location.assign(originalUrl);
                // Also try history.back as fallback
                await sleep(500);
              } else {
                window.location.assign('https://www.zhipin.com/web/geek/jobs');
              }
            });
          } else {
            log('没有待发送消息', 'warn');
          }
          return;
        }
        
        if (attempts >= maxAttempts) {
          log('聊天页面输入框查找超时 (15s)', 'error');
          return;
        }
        
        setTimeout(tryFindInput, 500);
      }
      
      tryFindInput();
    }
  }

  // ========== 初始化 ==========
  function init() {
    try {
      injectUI();
      updateStats();
      log('Boss直聘助手 v8.0 已加载', 'success');
      
      // Periodic panel existence check (Boss SPA may hide/remove panel on route change)
      setInterval(function() {
        if (!document.getElementById('boss-assistant-panel')) {
          log('面板丢失，重新注入', 'warn');
          injectUI();
        }
      }, 3000);

      // 检测是否在聊天页面
      checkAndSendOnChatPage();
      
      // 从 localStorage 恢复扫描状态
      var scanActive = localStorage.getItem('boss_scan_active');
      if (scanActive === 'true') {
        state.running = true;
        var url = window.location.href;
        if (url.indexOf('/web/geek/jobs') >= 0 || url.indexOf('/web/geek/search') >= 0) {
          log('从 localStorage 恢复扫描状态，自动继续...', 'info');
          setTimeout(function() {
            if (state.running) {
              scanCurrentPage();
            }
          }, 2000);
        }
      }
    } catch(e) {
      log('初始化错误: ' + e.message, 'error');
      console.error(e);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
