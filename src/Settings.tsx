import { useEffect, useState } from 'react'
import {
  HardDrive,
  ShieldCheck,
  KeyRound,
  Smartphone,
  RotateCw,
  Plus,
  Copy,
  Plug,
  Loader2,
  LockKeyhole,
  Clock3,
  Download,
  TabletSmartphone,
} from 'lucide-react'
import {
  api,
  Modal,
  Submit,
  Heading,
  SelectCourse,
  useLab,
  useBusy,
  when,
  type Item,
  type DialogState,
} from './ui.tsx'
import { sizeLabel } from '../shared.ts'
import { Connection } from './Connection.tsx'
import { ResearchSettings } from './Research.tsx'
const commandLabels: Item = { backup: '立即备份', verify: '校验并演练', restore: '隔离恢复' }
export function Settings() {
  const { data, open, notice, refresh } = useLab()
  const [settings, set] = useState<Item | null>(null),
    [network, setNetwork] = useState(''),
    [code, setCode] = useState<Item | null>(null),
    [snapshots, snaps] = useState<Item[] | null>(null)
  const { run, busy } = useBusy()
  const [canEnable, allowSetup] = useState(false)
  const [diagnosis, setDiagnosis] = useState<Item>({})
  const [health, healthSet] = useState<Item>({})
  async function networkAction(enable?: boolean) {
    const result = await api('settings/network', enable === undefined ? {} : { enable, confirm: true })
    setNetwork(result.status)
    setDiagnosis(result)
    allowSetup(result.canEnable === true)
    setCode(null)
    await load()
  }
  const load = async () => {
    if (data.local) set(await api('settings'))
  }
  useEffect(() => {
    if (!data.local) return
    void load().catch((e) => notice(e.message))
  }, [data.local, data.revision, data.accessVersion, data.backup.busy, data.backup.phase])
  useEffect(() => {
    if (code) {
      const t = setTimeout(() => setCode(null), Math.max(0, code.expires - Date.now()))
      return () => clearTimeout(t)
    }
  }, [code])
  if (!data.local)
    return (
      <>
        <Heading title="设置" />
        <div className="panel">
          <h3>已连接到电脑端</h3>
          <p>主库、备份口令、模型服务及设备授权仅在本机管理。可在这里调整学习时间预算。</p>
          {!/CMLAndroid\//.test(navigator.userAgent) && (
            <a className="secondary mt12" href="/install">
              <TabletSmartphone />
              安装到手机或 iPad
            </a>
          )}
          <div className="actions mt">
            <button className="secondary" onClick={() => open('budget')}>
              学习时间预算
            </button>
            <button
              className="quiet red"
              onClick={() =>
                open('confirm', {
                  title: '断开此设备？',
                  message: '再次访问时需要在电脑上重新配对。',
                  cb: async () => {
                    await api('logout', {})
                    location.reload()
                  },
                })
              }
            >
              断开设备
            </button>
          </div>
        </div>
        <Connection />
      </>
    )
  if (!settings) return <Heading title="读取本机设置…" />
  const bk = data.backup
  return (
    <>
      <Heading title="设置" subtitle="Carbon Model Lab 3.0.0 · 本机数据与连接" />
      <div className="settingsgrid">
        <section className="panel">
          <h2 className="sectionheading">
            <HardDrive />
            正式主库
          </h2>
          <div className="pathbox">{settings.main}</div>
          <div className="row wrap">
            <small>日常读写 · 请勿删除</small>
            <b>剩余 {sizeLabel(data.free)}</b>
          </div>
          <div className="lineblock">
            <div className="row">
              <span>文档解析</span>
              <small>{settings.parser ? '本地环境已安装' : '环境未配置'}</small>
            </div>
            <div className="row">
              <span>语义检索</span>
              <small>{data.engines.semantic ? '本地模型已安装' : '模型待安装'}</small>
            </div>
            <div className="row">
              <span>课堂转写</span>
              <small>{data.engines.speech ? '本地模型已安装' : '模型待安装'}</small>
            </div>
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => open('budget')}>
              <Clock3 />
              时间预算
            </button>
            <button
              className="quiet"
              onClick={() =>
                open('confirm', {
                  title: '清理预览缓存？',
                  message: '仅清理可重新生成的 PDF 预览，不影响原件、教学记忆与历史版本。',
                  cb: async () => {
                    const r = await api('settings/clear-previews', { confirm: true })
                    notice('清理了 ' + r.count + ' 个预览文件')
                    await refresh()
                  },
                })
              }
            >
              清理预览
            </button>
          </div>
        </section>
        <section className="panel">
          <div className="row wrap">
            <h2 className="sectionheading">
              <ShieldCheck />
              加密备份
            </h2>
            <span className={'tag ' + (bk.lastError ? 'red' : '')}>
              {bk.busy || (bk.lastError ? '上次操作未完成' : bk.phase)}
            </span>
          </div>
          <div className="pathbox">{bk.folder || '未设置目标'}</div>
          <p>独立备份盘，勿直接修改。初次全量，之后每日有变化或重要存档后增量写入。只恢复到隔离目录。</p>
          <div className={bk.configured ? 'note' : 'info'}>
            {bk.busy && <Loader2 className="spin" />}
            {bk.message}
            {bk.configured && bk.pending ? ' · 还有未备份更改' : ''}
          </div>
          {bk.written && (
            <small>
              最近写入 {when(bk.written)}　恢复核验 {when(bk.verified)}
            </small>
          )}
          {bk.counts && (
            <details className="restore-summary">
              <summary>上次验证的快照 · {bk.snapshot?.slice(0, 8)}</summary>
              <p>
                共 {bk.counts.courses} 门课程，{bk.counts.branches} 条路线，{bk.counts.checkpoints} 个节点，
                {bk.counts.memory} 条记忆。原件 {bk.files} 份，历史资料版本 {bk.counts.versions} 个。
              </p>
              <p>写入、校验和恢复验证分别记录，未完成的操作不会覆盖已验证的快照。</p>
            </details>
          )}
          <div className="actions mt12">
            {!bk.configured ? (
              <button className="primary" onClick={() => open('backup')}>
                <LockKeyhole />
                设置恢复口令
              </button>
            ) : (
              <>
                {['backup', 'verify'].map((action) => (
                  <button
                    key={action}
                    className="secondary"
                    disabled={!!bk.busy || busy}
                    onClick={() =>
                      run(async () => {
                        await api('settings/backup', { action })
                        await refresh()
                      })
                    }
                  >
                    {commandLabels[action]}
                  </button>
                ))}
                <button
                  className="quiet"
                  disabled={!!bk.busy || busy}
                  onClick={() =>
                    run(async () =>
                      snaps(snapshots ? null : (await api('settings/backup', { action: 'list' })).snapshots),
                    )
                  }
                >
                  查看快照
                </button>
              </>
            )}
          </div>
          {snapshots && (
            <div className="boxlist">
              {snapshots.map((s) => (
                <div className="row" key={s.id}>
                  <small>
                    {when(s.time)} · {s.id.slice(0, 8)}
                  </small>
                  <button
                    className="quiet"
                    onClick={() =>
                      open('confirm', {
                        title: '还原独立副本？',
                        message:
                          '恢复到主库 checkpoints 下新的空目录，校验资料指纹和分支。不会覆盖正式数据库。',
                        cb: async () => {
                          await api('settings/backup', { action: 'restore', snapshot: s.id, confirm: true })
                          await refresh()
                        },
                      })
                    }
                  >
                    隔离恢复
                  </button>
                </div>
              ))}
            </div>
          )}
          {settings.lastRecovery && <div className="pathbox">上次独立还原：{settings.lastRecovery}</div>}
          {settings.recoveryReport && (
            <p>
              独立副本 {settings.recoveryReport.snapshot} · 已核对 {settings.recoveryReport.files} 份原件、
              {settings.recoveryReport.counts?.branches} 条路线、{settings.recoveryReport.counts?.memory}{' '}
              条记忆，正式数据未覆盖。
            </p>
          )}
        </section>
        <section className="panel">
          <h2 className="sectionheading">
            <Smartphone />
            手机连接
          </h2>
          <p className="mt12">
            电脑保持开机并连入
            Tailscale。新版应用内置私网，首次登录后自动重连。网页版和安装页仍需浏览器能访问该私网。
          </p>
          <div className="info">
            {network || settings.tailURL || '检查私人网络是否已配置'}
            {diagnosis.onlinePhones != null && (
              <p>当前在线的手机：{diagnosis.onlinePhones} 台。网络在线不等于已配对。</p>
            )}
            {diagnosis.needsDNS && (
              <>
                <a
                  className="textbtn"
                  target="_blank"
                  rel="noreferrer"
                  href="https://login.tailscale.com/admin/dns"
                >
                  打开 Tailscale DNS 设置 ↗
                </a>
                <p>使用 HTTPS 证书时设备域名将出现在公开的证书透明度日志中，网页内容仍限私人网络。</p>
              </>
            )}
          </div>
          {settings.tailURL && (
            <div className="pairdisplay">
              <img src={settings.qr} width="132" height="132" alt="私人访问地址二维码" />
              <div>
                <b className="pair-subtitle">训练台首页</b>
                <code>{settings.tailURL}</code>
                {code && (
                  <>
                    <strong>
                      {code.code.slice(0, 4)} {code.code.slice(4)}
                    </strong>
                    <small>配对码 5 分钟有效，仅使用一次</small>
                  </>
                )}
              </div>
            </div>
          )}
          {settings.lastDevicePair && <small>最近设备配对 · {when(settings.lastDevicePair)}</small>}
          <div className="actions mt12">
            <button className="secondary" disabled={busy} onClick={() => run(() => networkAction())}>
              <RotateCw />
              检查连接
            </button>
            {canEnable && !settings.tailURL && (
              <button
                className="primary"
                onClick={() =>
                  open('confirm', {
                    title: '仅在私人网络启用训练台？',
                    message:
                      '使用 Tailscale Serve 的 8443 HTTPS 端口指向本机训练台。保留已有服务，不打开公网。手机仍需输入配对码。',
                    cb: () => networkAction(true),
                  })
                }
              >
                启用私人入口
              </button>
            )}
            {settings.tailURL?.endsWith(':8443') && (
              <button
                className="quiet"
                onClick={() =>
                  open('confirm', {
                    title: '关闭手机入口？',
                    message: '仅关闭训练台专用的 8443 入口，电脑本机仍可使用。已配对的设备可单独撤销。',
                    cb: () => networkAction(false),
                  })
                }
              >
                关闭入口
              </button>
            )}
            <button
              className="secondary"
              disabled={busy || !settings.tailURL}
              onClick={() => run(async () => setCode(await api('settings/pair', {})))}
            >
              生成配对码
            </button>
          </div>
          <div className="install-clients">
            <h3 className="inline">
              <TabletSmartphone />
              安装手机与平板应用
            </h3>
            {settings.installQR && (
              <div className="pairdisplay install-qr">
                <img width="136" height="136" src={settings.installQR} alt="客户端安装页二维码" />
                <div>
                  <b>安卓与 iPad 独立应用</b>
                  <p>
                    安装包可在电脑下载后传到设备。首次在应用内登录 Tailscale，无需切换现有
                    VPN；扫码下载时浏览器需能访问私人网络。
                  </p>
                  <small>二维码只含私人安装网址，不含配对码。</small>
                </div>
              </div>
            )}
            {settings.android ? (
              <a className="secondary" href="/install/CML-Android.apk" download>
                <Download />
                下载 Android APK · {settings.android.version}
              </a>
            ) : (
              <small>此主机暂未发布已签名的 Android 客户端。</small>
            )}
            {settings.ipad && (
              <>
                <a className="secondary" href="/install/CML-iPad.ipa" download>
                  <Download />
                  下载 iPad IPA · {settings.ipad.version}
                </a>
                <small>用 Windows + AltStore Classic 签名安装。免费签名请在 7 天内刷新。</small>
              </>
            )}
            <p>首次核对地址，缺少配对时点上方「生成配对码」。已有有效配对可继续使用。</p>
          </div>
        </section>
        <section className="panel">
          <div className="row wrap">
            <h2 className="sectionheading">
              <Plug />
              教学服务
            </h2>
            <span className="tag">{settings.mesh ? '已发现 Agent Mesh' : '桥接未安装'}</span>
          </div>
          <p className="mt12">
            Codex、Antigravity、DSH 通过现有桌面桥接调用。只有在教学入口确认后才会发送；不自动改派。
          </p>
          {Object.entries<string>({ codex: 'Codex', dsh: 'DSH', antigravity: 'Antigravity' }).map(
            ([id, name]) => (
              <div className="line row" key={id}>
                <b>{name}</b>
                <small className={health[id]?.disabled ? 'red' : ''}>{health[id]?.label || '尚未检查'}</small>
              </div>
            ),
          )}
          <button
            className="textbtn mt12"
            disabled={busy}
            onClick={() => run(async () => healthSet(await api('teach/health')))}
          >
            <RotateCw />
            只检查连接，不调用模型
          </button>
          {settings.providers.map((p: Item) => (
            <div className="line row" key={p.id}>
              <div>
                <b>{p.label}</b>
                <small>{p.model}</small>
              </div>
              <button
                className="quiet red"
                onClick={() =>
                  open('confirm', {
                    title: '移除该服务？',
                    message: '移除连接及本机密钥，已有教学历史保留。',
                    cb: async () => {
                      await api('settings/provider', { remove: p.id, confirm: true })
                      await refresh()
                    },
                  })
                }
              >
                移除
              </button>
            </div>
          ))}
          <div className="actions mt">
            <button className="secondary" onClick={() => open('provider')}>
              <Plus />
              添加兼容服务
            </button>
          </div>
        </section>
        {settings.research && (
          <ResearchSettings
            resources={settings.research}
            reload={async () => {
              await refresh()
              await load()
            }}
          />
        )}
        <section className="panel spanall">
          <div className="row wrap">
            <h2 className="sectionheading">
              <KeyRound />
              授权与设备
            </h2>
            <button className="secondary" disabled={!data.courses.length} onClick={() => open('grant')}>
              <Plus />
              授权外部助手
            </button>
          </div>
          <p className="mt12">
            MCP 和 REST
            使用同一份授权，每份只对一门课程的指定路线有效。切换路线自动暂停旧授权，撤销后立即失效。
          </p>
          {settings.grants.map((g: Item) => (
            <div className="line row wrap" key={g.id}>
              <div>
                <b>{g.label}</b>
                <small>
                  {g.scope === 'device'
                    ? '已配对设备'
                    : (data.courses.find((c) => c.id === g.course)?.title || '已归档课程') +
                      ' · ' +
                      (g.scope === 'read' ? '只读' : '可追加及提交建议')}{' '}
                  · 到期 {when(new Date(g.expires).toISOString(), false)}
                </small>
              </div>
              <button
                className="quiet red"
                onClick={() =>
                  open('confirm', {
                    title: '撤销此授权？',
                    message: '撤销后，客户端或设备需要重新配对。',
                    cb: async () => {
                      await api('settings/revoke', { id: g.id, confirm: true })
                      await load()
                    },
                  })
                }
              >
                撤销
              </button>
            </div>
          ))}
          {!settings.grants.length && <div className="lineblock muted">还没有其他设备或外部客户端。</div>}
        </section>
      </div>
    </>
  )
}
export function SetupForm({ x }: { x: DialogState }) {
  const { data, close, refresh, notice } = useLab()
  const [course, setCourse] = useState(data.courses[0]?.id || ''),
    [secret, show] = useState<Item | null>(null)
  if (x.type === 'backup')
    return (
      <Modal title="配置加密备份" close={close}>
        <Submit
          submit="启用并首次备份"
          onSave={async (fd) => {
            const value = String(fd.get('pass'))
            if (value !== fd.get('repeat')) throw Error('两次输入的口令不一致')
            await api('settings/backup', {
              action: 'setup',
              secret: value,
              confirm: fd.get('saved') === 'on',
            })
            await refresh()
            close()
            notice('已开始加密备份，请在设置中查看校验状态')
          }}
        >
          <div className="warning">
            口令丢失后，不能仅凭备份找回资料。请先存放在独立的密码管理器或离线介质中，不要放在备份目录。
          </div>
          <label>
            恢复口令
            <input
              type="password"
              required
              name="pass"
              minLength={12}
              maxLength={500}
              autoComplete="new-password"
              placeholder="至少 12 位"
            />
          </label>
          <label>
            再次输入
            <input type="password" required name="repeat" autoComplete="new-password" />
          </label>
          <small>
            已有仓库请使用原口令。自动备份所需的副本由本机 Windows 当前用户保护，口令不会写入主库和源码。
          </small>
          <label className="checkbox">
            <input type="checkbox" required name="saved" />
            我已在其他安全位置保存恢复口令
          </label>
        </Submit>
      </Modal>
    )
  if (x.type === 'provider')
    return (
      <Modal title="添加模型服务" close={close}>
        <Submit
          submit="保存到本机"
          onSave={async (fd) => {
            await api('settings/provider', Object.fromEntries(fd))
            await refresh()
            close()
            notice('服务已保存，未发起模型调用')
          }}
        >
          <label>
            显示名称
            <input name="label" required maxLength={48} placeholder="我的教学助手" />
          </label>
          <label>
            兼容服务地址
            <input name="url" type="url" required placeholder="https://…/v1" />
          </label>
          <label>
            模型名称
            <input name="model" required />
          </label>
          <label>
            支持的思考强度（可选）
            <input name="efforts" placeholder="例如 low,medium,high" maxLength={120} />
            <small>仅填写该模型实际支持的 reasoning_effort 值，留空则不传。</small>
          </label>
          <label className="checkbox">
            <input type="checkbox" name="vision" />
            模型支持 image_url 原图输入；未勾选时仅发本地 OCR 文字
          </label>
          <label>
            API 密钥 <small>本地无鉴权模型可留空</small>
            <input name="secret" type="password" autoComplete="off" />
          </label>
          <small>
            适配 Chat Completions。远端只允许 HTTPS，凭据由当前 Windows 账户保护。外部模型不继承电脑操作权限。
          </small>
        </Submit>
      </Modal>
    )
  return (
    <Modal title="授权外部助手" close={close}>
      {secret ? (
        <div className="fields">
          <div className="warning">
            授权值只显示本次。请安全传给本机 MCP 客户端，勿发给聊天模型或提交到仓库。
          </div>
          <div className="pathbox">
            课程：{secret.course}
            <br />
            路线：{secret.branch}
          </div>
          <input type="password" readOnly value={secret.token} aria-label="一次性展示的授权值" />
          <button
            className="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(secret.token)
              notice('已复制，请妥善保管并及时清理剪贴板')
            }}
          >
            <Copy />
            复制授权值
          </button>
          <button
            className="primary"
            onClick={() => {
              close()
              void refresh()
            }}
          >
            完成
          </button>
        </div>
      ) : (
        <Submit
          submit="生成专用授权"
          onSave={async (fd) => {
            const r = await api('settings/grant', {
              label: fd.get('label'),
              scope: fd.get('scope'),
              days: Number(fd.get('days')),
              course,
              confirm: true,
            })
            show(r)
            await refresh()
          }}
        >
          <label>
            客户端名称
            <input required name="label" maxLength={60} placeholder="例如：个人笔记助手" />
          </label>
          <label>
            当前学习路线
            <SelectCourse id={course} onChange={setCourse} />
          </label>
          <small>
            仅授权：
            {
              data.courses
                .find((c) => c.id === course)
                ?.branches.find((b) => b.id === data.courses.find((c) => c.id === course)?.branch)?.label
            }
          </small>
          <div className="two">
            <label>
              权限
              <select name="scope">
                <option value="read">只读检索</option>
                <option value="write">可追加资料、记忆和建议</option>
              </select>
            </label>
            <label>
              有效天数
              <input required type="number" min={1} max={365} name="days" defaultValue={30} />
            </label>
          </div>
          <small>写入权限不含删除、修改原始文件或执行电脑命令。进度和计划调整需由你确认。</small>
        </Submit>
      )}
    </Modal>
  )
}
