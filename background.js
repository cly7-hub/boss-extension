(function() {
  chrome.runtime.onInstalled.addListener(function(details) {
    if (details.reason === 'install') {
      console.log('Boss直聘助手已安装');
    }
  });

  chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
    if (message.action === 'debug') {
      if (sender.tab && sender.tab.id) {
        chrome.scripting.executeScript({
          target: { tabId: sender.tab.id },
          func: function() {
            var result = {
              url: window.location.href,
              selectors: {},
              chatButtons: [],
              candidateParents: 0,
              firstParentClass: ''
            };
            var selList = [
              '[class*=job-card]', '[class*=job-item]', '[class*=recommend]',
              '.btn', 'a.btn', 'textarea', '[contenteditable=true]',
              '[class*=session]', '[class*=chat-item]', '[class*=boss-item]',
              'a[href*=session]', 'a[href*=job_detail]'
            ];
            for (var i = 0; i < selList.length; i++) {
              var found = document.querySelectorAll(selList[i]);
              if (found.length > 0) {
                result.selectors[selList[i]] = found.length;
              }
            }
            var allBtns = document.querySelectorAll('a, button, span, div');
            for (var i = 0; i < allBtns.length; i++) {
              var txt = (allBtns[i].textContent || '').replace(/\\s+/g, '');
              if (txt.indexOf('沟通') >= 0 || txt.indexOf('BOSS') >= 0 || txt.indexOf('打招呼') >= 0) {
                var r = allBtns[i].getBoundingClientRect();
                if (r.width > 0) {
                  result.chatButtons.push({
                    tag: allBtns[i].tagName,
                    className: allBtns[i].className,
                    text: txt.substring(0, 50)
                  });
                }
              }
            }
            var texts = document.body.textContent || '';
            if (texts.indexOf('岗位职责') >= 0 || texts.indexOf('职位描述') >= 0) {
              result.candidateParents = 1;
              result.firstParentClass = document.body.className || 'body';
            }
            return result;
          }
        }).then(function(results) {
          if (results && results[0] && results[0].result) {
            sendResponse(results[0].result);
          } else {
            sendResponse({ error: 'no result' });
          }
        }).catch(function(err) {
          sendResponse({ error: err.message });
        });
      } else {
        sendResponse({ error: 'no tab id' });
      }
      return true;
    }
    return false;
  });
})();
