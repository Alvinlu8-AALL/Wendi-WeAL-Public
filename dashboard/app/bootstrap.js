(async () => {
  try {
    await window.WendiAppearance?.ready;
    window.desktopState = await window.desktopBridge.load();
    const script = document.createElement('script');
    script.src = 'app.js';
    script.onload = () => {
      const nativeScript=document.createElement('script');nativeScript.src='wechat-native/ui.js';nativeScript.onload=()=>{const aiScript=document.createElement('script');aiScript.src='ai/ui.js';aiScript.onload=()=>{const expression=document.createElement('script');expression.src='expression-ui.js';expression.onload=()=>{const memory=document.createElement('script');memory.src='memory-ui.js';memory.onload=()=>{const library=document.createElement('script');library.src='public-library-ui.js';library.onload=()=>{const media=document.createElement('script');media.src='media-library-ui.js';media.onload=()=>{const music=document.createElement('script');music.src='music/ui.js';music.onload=()=>{const dash=document.createElement('script');dash.src='dashboard.js';dash.onload=()=>{const setup=document.createElement('script');setup.src='public-setup-ui.js';document.body.appendChild(setup);};document.body.appendChild(dash);};document.body.appendChild(music);};document.body.appendChild(media);};document.body.appendChild(library);};document.body.appendChild(memory);};document.body.appendChild(expression);};document.body.appendChild(aiScript);};document.body.appendChild(nativeScript);
      window.desktopBridge.onAction(action => {
        if (action === 'export') window.exportConfig();
        if (action === 'import') window.importNativeConfig();
      });
    };
    document.body.appendChild(script);
  } catch (error) {
    const message = document.createElement('p');
    message.style.cssText = 'font:16px Segoe UI,sans-serif;padding:48px;color:#183953';
    message.textContent = '无法读取应用配置：' + error.message;
    document.body.replaceChildren(message);
  }
})();
