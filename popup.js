(function() {
  function getCurrentTab() {
    return new Promise(function(resolve) {
      chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
        resolve(tabs[0]);
      });
    });
  }

  function sendMessageToContent(msg) {
    getCurrentTab().then(function(tab) {
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, msg);
      }
    });
  }

  document.getElementById('startBtn').addEventListener('click', function() {
    sendMessageToContent({ action: 'start' });
  });

  document.getElementById('stopBtn').addEventListener('click', function() {
    sendMessageToContent({ action: 'stop' });
  });

  document.getElementById('debugBtn').addEventListener('click', function() {
    sendMessageToContent({ action: 'debug' });
  });

  document.getElementById('clearBtn').addEventListener('click', function() {
    localStorage.removeItem('boss_greeted_ids');
    alert('状态已清除');
  });
})();
