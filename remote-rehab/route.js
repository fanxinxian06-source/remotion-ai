'use strict';

const pageParams = new URLSearchParams(location.search);
if (pageParams.get('view') === 'rehab') {
  document.documentElement.classList.add('rehab-only');
  document.title = '远程康复 · ReMotion AI';
  document.querySelector('meta[name="description"]').content =
    '远程康复概念演示：训练数据为合成示例；摄像头仅在用户主动授权后于浏览器本地处理。';
}

if (window.top === window && !pageParams.has('edge') && !pageParams.has('full')) {
  location.replace('split.html');
}
