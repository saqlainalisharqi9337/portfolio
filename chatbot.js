(function(){
var launcher=document.getElementById('portfolio-chat-launcher');
var chatWindow=document.getElementById('portfolio-chat-window');
var minimizeButton=document.getElementById('portfolio-chat-minimize');
var closeButton=document.getElementById('portfolio-chat-close');
var messagesView=document.getElementById('portfolio-chat-messages');
var suggestions=document.getElementById('portfolio-chat-suggestions');
var form=document.getElementById('portfolio-chat-form');
var input=document.getElementById('portfolio-chat-input');
var sendButton=form.querySelector('button[type="submit"]');
var history=[];
var pending=false;
var closeTimer=null;

function scrollMessages(){messagesView.scrollTop=messagesView.scrollHeight}

function appendMessage(text,role,isError){
var message=document.createElement('div');
message.className='portfolio-chat-message '+role+(isError?' error':'');
var paragraph=document.createElement('p');
paragraph.textContent=text;
message.appendChild(paragraph);
messagesView.appendChild(message);
scrollMessages();
return message;
}

function setOpen(open){
if(closeTimer){clearTimeout(closeTimer);closeTimer=null}
chatWindow.hidden=!open;
chatWindow.classList.remove('is-closing');
launcher.setAttribute('aria-expanded',String(open));
launcher.setAttribute('aria-label',open?'Close Portfolio AI Assistant':'Open Portfolio AI Assistant');
if(open){
chatWindow.classList.remove('is-minimized');
minimizeButton.setAttribute('aria-label','Minimize chat');
}
}

function closeChat(){
if(closeTimer){clearTimeout(closeTimer);closeTimer=null}
chatWindow.classList.remove('is-minimized');
chatWindow.classList.add('is-closing');
launcher.setAttribute('aria-expanded','false');
launcher.setAttribute('aria-label','Open Portfolio AI Assistant');
closeTimer=setTimeout(function(){
chatWindow.hidden=true;
chatWindow.classList.remove('is-closing');
closeTimer=null;
},matchMedia('(prefers-reduced-motion: reduce)').matches?0:160);
launcher.focus();
}

function sendMessage(text){
var content=(text||'').trim();
if(!content||pending)return;
input.value='';
input.style.height='';
suggestions.classList.add('is-hidden');
appendMessage(content,'user',false);
history.push({role:'user',content:content});
history=history.slice(-12);
pending=true;
input.disabled=true;
sendButton.disabled=true;
form.setAttribute('aria-busy','true');
var typing=document.createElement('div');
typing.className='portfolio-chat-message assistant portfolio-chat-typing';
typing.setAttribute('role','status');
typing.setAttribute('aria-label','Assistant is typing');
typing.innerHTML='<span></span><span></span><span></span>';
messagesView.appendChild(typing);
scrollMessages();

fetch('/api/chat',{
method:'POST',
headers:{'Content-Type':'application/json'},
body:JSON.stringify({messages:history})
}).then(function(response){
return response.json().catch(function(){return null}).then(function(data){
if(!response.ok)throw new Error(data&&typeof data.error==='string'?data.error:'The assistant service is unavailable right now.');
if(!data||typeof data.reply!=='string'||!data.reply.trim())throw new Error('The assistant returned an empty response. Please try again.');
return data.reply.trim();
});
}).then(function(reply){
appendMessage(reply,'assistant',false);
history.push({role:'assistant',content:reply});
while(history.length>10)history.splice(0,2);
}).catch(function(error){
appendMessage(error.message||'Sorry, I could not reach the assistant. Please try again in a moment.','assistant',true);
}).finally(function(){
typing.remove();
pending=false;
input.disabled=false;
sendButton.disabled=false;
form.removeAttribute('aria-busy');
scrollMessages();
});
}

launcher.addEventListener('click',function(){
if(chatWindow.hidden||chatWindow.classList.contains('is-closing')){setOpen(true);input.focus();return}
if(chatWindow.classList.contains('is-minimized')){
chatWindow.classList.remove('is-minimized');
minimizeButton.setAttribute('aria-label','Minimize chat');
input.focus();
return;
}
closeChat();
});

minimizeButton.addEventListener('click',function(){
chatWindow.classList.add('is-minimized');
minimizeButton.setAttribute('aria-label','Restore chat');
launcher.focus();
});

closeButton.addEventListener('click',closeChat);

form.addEventListener('submit',function(event){
event.preventDefault();
sendMessage(input.value);
});

input.addEventListener('keydown',function(event){
if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){
event.preventDefault();
form.requestSubmit();
}
});

input.addEventListener('input',function(){
input.style.height='auto';
input.style.height=Math.min(input.scrollHeight,100)+'px';
});

suggestions.addEventListener('click',function(event){
var button=event.target.closest('button');
if(button)sendMessage(button.textContent);
});

document.addEventListener('keydown',function(event){
if(event.key==='Escape'&&!chatWindow.hidden)closeChat();
});
})();
