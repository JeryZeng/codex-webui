import { codexIcon } from './codex-icons.js';

const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};
function button(label, action, className, icon) {
  const el = node('button', label, className);
  el.type = 'button';
  if (icon) el.insertAdjacentHTML('afterbegin', codexIcon(icon));
  el.onclick = action;
  return el;
}
async function request(payload) {
  const response = await fetch('/api/remotes', payload ? {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(payload),
  } : {cache:'no-store'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}

export function manageRemotes(updateMenu, select) {
  const dialog = node('dialog');
  dialog.id = 'remoteSettings';
  dialog.setAttribute('aria-labelledby','remoteTitle');
  const title = node('h2');
  title.id = 'remoteTitle';
  const body = node('div', '', 'remote-body');
  const status = node('p', '', 'remote-status');
  status.setAttribute('role','status');
  const header = node('header');
  const close = button('', () => dialog.close(), '', 'x');
  close.setAttribute('aria-label','关闭');
  header.append(title,close);
  dialog.append(header,body,status);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  let servers = [];
  function page(label) {
    title.textContent = label;
    status.textContent = '';
    body.replaceChildren();
    dialog.scrollTop = 0;
  }
  async function run(payload, done) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy','true');
    status.textContent = '连接中…';
    status.classList.remove('error');
    try {
      const data = await request(payload);
      status.textContent = data.message || '';
      if (data.servers) {
        servers = data.servers;
        updateMenu(servers);
      }
      if (dialog.open) done?.(data);
    } catch (error) {
      status.classList.add('error');
      status.textContent = error.message;
    } finally { dialog.removeAttribute('aria-busy'); }
  }
  function list() {
    page('远程服务器');
    if (!servers.length) body.append(node('p','通过 WebUI 主机的 SSH 连接，使用服务器或 Docker 容器里的 Codex。'));
    for (const server of servers) {
      const group = node('section');
      const edit = button(server.name, () => form(server), 'server-name', 'pencil');
      edit.append(node('small',server.host));
      group.append(edit);
      for (const env of server.environments) {
        const row = node('div','','remote-row');
        const open = button(env.name,() => { dialog.close(); select(env.id); }, 'remote-name');
        open.prepend(node('small',env.container ? 'Docker' : 'SSH'));
        const edit = button('编辑', () => form(server,env));
        row.append(open,edit);
        group.append(row);
      }
      group.append(button('添加环境', () => form(server,{}),'remote-add','plus'));
      body.append(group);
    }
    body.append(button('添加服务器', () => form({}), 'primary','plus'));
  }
  function form(server, env) {
    const editing = env || server;
    const action = env ? 'Env' : 'Server';
    const ids = {serverId:server.id,envId:env?.id};
    page((editing.id ? '编辑' : '添加') + (env ? '环境 · ' + server.name : '服务器'));
    const fields = node('form');
    fields.autocomplete = 'off';
    const values = () => ({...ids,...Object.fromEntries(new FormData(fields))});
    function field(key, label, placeholder, required=false) {
      const line = node('label',label);
      const input = node('input');
      Object.assign(input,{name:key,placeholder,value:editing[key] || '',required,spellcheck:false});
      input.setAttribute('autocapitalize','none');
      input.setAttribute('autocorrect','off');
      line.append(input);
      fields.append(line);
      return input;
    }
    const name = field('name', '显示名称', env ? '例如 开发环境' : '例如 开发服务器', true);
    name.maxLength = 40;
    if (env) {
      const types = node('div','','remote-row');
      fields.append(types);
      const container = field('container','容器名','选择运行中的容器，或手动输入');
      const options = node('select');
      options.id = 'containerNames';
      options.hidden = true;
      options.setAttribute('aria-label','运行中的容器');
      options.onchange = () => { if (options.value) container.value = options.value; };
      const fetchNames = button('读取运行中的容器', () => run({...ids,action:'containers'}, ({containers}) => {
        options.replaceChildren(new Option('选择运行中的容器',''), ...containers.map(value => new Option(value,value)));
        options.hidden = !containers.length;
        status.textContent = containers.length ? '找到 ' + containers.length + ' 个容器' : '没有运行中的容器';
        if (containers.length === 1 && !container.value) container.value = containers[0];
        if (containers.length > 1) options.focus();
      }), 'remote-add','refreshCw');
      fields.append(options,fetchNames);
      const user = field('containerUser','容器用户（可选）','默认使用容器配置');
      function type(docker) {
        for (const input of [container,user]) {
          input.disabled = !docker;
          input.parentElement.hidden = !docker;
        }
        container.required = docker;
        fetchNames.hidden = !docker;
        options.hidden = !docker || !options.options.length;
        types.firstChild.setAttribute('aria-pressed',String(!docker));
        types.lastChild.setAttribute('aria-pressed',String(docker));
      }
      types.append(button('SSH 主机',()=>type(false)),button('Docker',()=>type(true)));
      type(!!env.container);
      field('cwd','工作目录（可选）','默认用户主目录，例如 /workspace');
      field('codex','Codex 可执行文件（可选）','从 PATH 查找，或填写绝对路径');
      fields.append(node('p','目标环境需要 Node.js 20+ 和已登录的 Codex。首次连接会通过 SSH 启动后台进程。'));
    } else {
      field('host','主机或 SSH 别名','例如 dev.example.com',true);
      field('user','SSH 用户（可选）','沿用 SSH 配置');
      field('port','SSH 端口（可选）','沿用 SSH 配置，默认 22').inputMode = 'numeric';
      field('identity','密钥文件名（可选）','例如 id_ed25519');
      fields.append(node('p','使用 WebUI 主机的 ~/.ssh 配置和已信任的主机指纹。密钥仅填写文件名，请勿粘贴私钥或密码。'));
    }
    const actions = node('div','','remote-row');
    const test = button('测试连接', () => {
      if (fields.reportValidity()) run({...values(), action:env ? 'testEnv' : 'testSSH'});
    });
    const save = button('保存',null,'primary');
    save.type = 'submit';
    actions.append(button('返回',list),test,save);
    fields.append(actions);
    fields.onsubmit = event => {
      event.preventDefault();
      run({...values(),action:'save'+action}, () => {
        if (!env && !server.id) form(servers.at(-1),{});
        else list();
      });
    };
    if (editing.id) {
      const remove = button('删除' + (env ? '环境' : '服务器'), () => {
        const confirm = node('div','','remote-row');
        confirm.append(button('取消',()=>confirm.replaceWith(remove)),
          button('确认删除',()=>run({...ids,action:'remove'+action},list),'danger'));
        remove.replaceWith(confirm);
        status.textContent = env ? '仅移除连接配置，保留远程文件。' : '此服务器下的所有环境配置都会移除。';
      },'danger');
      fields.append(remove);
    }
    body.append(fields);
  }
  page('远程服务器');
  run(null,list);
}
