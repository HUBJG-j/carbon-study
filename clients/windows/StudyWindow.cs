using System;
using System.Drawing;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CarbonModelLab {
    internal sealed class StudyWindow : Form {
        private readonly string initial;
        private readonly bool main;
        private readonly WebView2 page=new WebView2();
        private readonly Panel cover=new Panel();
        private readonly Label caption=new Label(),description=new Label();
        private readonly Button retry=new Button();
        private readonly Timer deadline=new Timer();
        private bool started,probing,approvedClose,closing,full;
        private Rectangle before;
        private FormWindowState prior;
        private long generation;
        private static CoreWebView2Environment environment;
        private static Task<CoreWebView2Environment> setup;
        private static bool isLaunching;
        private static readonly Color Paper=Color.FromArgb(255,254,250),Green=Color.FromArgb(39,93,77);
        protected override bool ShowWithoutActivation {get{return Program.Probe;}}
        internal StudyWindow(string address,bool primary) {
            initial=address;main=primary;
            Text=Program.Title+"  ·  CML";
            BackColor=Paper;Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            Font=new Font("Microsoft YaHei UI",10);
            AutoScaleMode=AutoScaleMode.Dpi;
            StartPosition=FormStartPosition.CenterScreen;
            Rectangle bounds=Screen.PrimaryScreen.WorkingArea;
            Size=new Size(Math.Min(bounds.Width,1380),Math.Min(bounds.Height,920));
            MinimumSize=new Size(590,480);
            if(Program.Probe){
                StartPosition=FormStartPosition.Manual;Location=new Point(-23000,-22000);
                Opacity=0;ShowInTaskbar=false;Size=new Size(1280,880);
            }
            page.Dock=DockStyle.Fill;page.DefaultBackgroundColor=Paper;
            Controls.Add(page);
            cover.Dock=DockStyle.Fill;cover.BackColor=Paper;
            var card=new Panel{Width=520,Height=290,BackColor=Paper};
            var mark=new PictureBox{SizeMode=PictureBoxSizeMode.Zoom,Size=new Size(60,60),Location=new Point(230,0)};
            using(var imageStream=new MemoryStream(Program.Resource("cml.png"))){
                using(var original=Image.FromStream(imageStream)){mark.Image=new Bitmap(original);}
            }
            card.Controls.Add(mark);
            caption.Font=new Font("Microsoft YaHei UI",16,FontStyle.Bold);caption.ForeColor=Green;
            caption.TextAlign=ContentAlignment.MiddleCenter;caption.SetBounds(0,78,520,46);
            description.ForeColor=Color.FromArgb(80,103,91);description.TextAlign=ContentAlignment.MiddleCenter;
            description.SetBounds(14,129,492,68);
            retry.Text="重新连接";retry.BackColor=Green;retry.ForeColor=Color.White;retry.FlatStyle=FlatStyle.Flat;
            retry.Cursor=Cursors.Hand;retry.SetBounds(181,213,158,45);retry.Click+=async delegate {await Open();};
            card.Controls.Add(caption);card.Controls.Add(description);card.Controls.Add(retry);
            cover.Controls.Add(card);
            cover.Resize+=delegate {card.Left=(cover.ClientSize.Width-card.Width)/2;card.Top=(cover.ClientSize.Height-card.Height)/2;};
            Controls.Add(cover);cover.BringToFront();
            Status("碳基小模型训练台","正在连接电脑上的学习主库…",false);
            deadline.Interval=45000;
            deadline.Tick+=delegate { deadline.Stop(); Status("连接超时","请确认主库所在磁盘可用，或检查训练台后台服务。",true); };
            Shown+=async delegate {await Open();};
            FormClosing+=ClosingWindow;
            FormClosed+=delegate {deadline.Stop();deadline.Dispose();page.Dispose();if(mark.Image!=null)mark.Image.Dispose();};
        }
        private void Status(string heading,string detail,bool error) {
            if(IsDisposed)return;
            caption.Text=heading;description.Text=detail;retry.Visible=error;cover.Visible=true;cover.BringToFront();
            if(error){
                deadline.Stop();started=false;
                if(Program.Probe){Program.Receipt("error",heading+" / "+detail,false);Program.Result=3;approvedClose=true;BeginInvoke((Action)Close);}
            }
        }
        private static bool Healthy(){
            try{
                var request=(HttpWebRequest)WebRequest.Create(Program.Origin+"/api/health");
                request.Proxy=null;request.AllowAutoRedirect=false;request.Timeout=1800;request.ReadWriteTimeout=2000;
                using(var response=(HttpWebResponse)request.GetResponse()){
                    if(response.StatusCode!=HttpStatusCode.OK||response.ContentLength>8192)return false;
                    using(var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)){
                        char[] data=new char[8192];int count=reader.ReadBlock(data,0,data.Length);
                        var v=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(new string(data,0,count));
                        return v!=null&&v.ContainsKey("service")&&"carbon-model-lab".Equals(v["service"])&&v.ContainsKey("ok")&&true.Equals(v["ok"]);
                    }
                }
            }catch{return false;}
        }
        private static async Task<bool> EnsureHost(){
            if(await Task.Run((Func<bool>)Healthy))return true;
            if((Program.Probe&&!Program.LinkProbe)||String.IsNullOrEmpty(Program.HostRoot)||isLaunching)return false;
            isLaunching=true;
            try{
                string python=Path.Combine(Program.HostRoot,".venv","Scripts","pythonw.exe");
                string launch=Path.Combine(Program.HostRoot,"scripts","desktop.pyw");
                if(!File.Exists(python)||!File.Exists(launch))return false;
                var info=new ProcessStartInfo(python,"-B -X utf8 \""+launch+"\""){
                    CreateNoWindow=true,UseShellExecute=false,WindowStyle=ProcessWindowStyle.Hidden,WorkingDirectory=Program.HostRoot
                };
                foreach(string name in new[]{"CML_HOME","CML_BACKUP","CML_PORT","CML_CONFIG","PYTHONPATH","PYTHONHOME"})info.EnvironmentVariables.Remove(name);
                using(var process=Process.Start(info)){
                    Program.Receipt("local-service","Started existing desktop host without a browser",true);
                    for(int i=0;i<50;i++){
                        await Task.Delay(380);
                        if(await Task.Run((Func<bool>)Healthy))return true;
                        if(process.HasExited&&process.ExitCode!=0)return false;
                    }
                }
                return false;
            }finally{isLaunching=false;}
        }
        private static Task<CoreWebView2Environment> CreateEngine(){
            CoreWebView2Environment.SetLoaderDllFolderPath(Program.Loader);
            var options=new CoreWebView2EnvironmentOptions();
            options.AllowSingleSignOnUsingOSPrimaryAccount=false;
            options.Language="zh-CN";
            return CoreWebView2Environment.CreateAsync(null,Program.Profile,options);
        }
        private async Task Open(){
            if(started||IsDisposed)return;
            started=true;deadline.Stop();deadline.Start();
            long attempt=++generation;
            Status("碳基小模型训练台","正在连接电脑上的学习主库…",false);
            try{
                var ready=EnsureHost();
                if(setup==null||setup.IsFaulted)setup=CreateEngine();
                environment=await setup;
                if(IsDisposed||attempt!=generation)return;
                if(page.CoreWebView2==null){
                    await page.EnsureCoreWebView2Async(environment);
                    if(IsDisposed||attempt!=generation)return;
                    Attach(page.CoreWebView2);
                }
                if(!await ready){
                    Status("尚未连接到本机训练台","请确认主库所在磁盘可用，并已在这台电脑安装 CML 主机服务。\n独立窗口不会另建数据库。",true);return;
                }
                if(!IsDisposed&&attempt==generation)page.CoreWebView2.Navigate(initial);
            }catch(WebView2RuntimeNotFoundException){Status("缺少 Microsoft Edge WebView2","请安装微软官方 Evergreen WebView2 运行时后重试。",true);}
            catch(Exception e){Status("打开训练台失败",e.GetType().Name+" / "+e.HResult.ToString("X"),true);}
        }
        private void Attach(CoreWebView2 core){
            var s=core.Settings;
            s.AreHostObjectsAllowed=false;s.IsWebMessageEnabled=false;s.AreDevToolsEnabled=false;
            s.IsBuiltInErrorPageEnabled=false;s.IsStatusBarEnabled=false;
            s.IsGeneralAutofillEnabled=false;s.IsPasswordAutosaveEnabled=false;
            s.AreDefaultContextMenusEnabled=true;s.IsZoomControlEnabled=true;
            s.UserAgent=s.UserAgent+" CMLDesktop/2.1.0";
            core.PermissionRequested+=(sender,e)=>{e.State=CoreWebView2PermissionState.Deny;};
            core.NavigationStarting+=(sender,e)=>{
                if(Program.Own(e.Uri))return;
                e.Cancel=true;
                if(e.IsUserInitiated&&!e.IsRedirected)Outside(e.Uri);
            };
            core.NewWindowRequested+=(sender,e)=>{
                e.Handled=true;
                if(!e.IsUserInitiated||Program.Probe)return;
                string address=e.Uri;
                if(Program.Own(address))BeginInvoke((Action)(()=>new StudyWindow(address,false).Show(this)));
                else Outside(address);
            };
            core.LaunchingExternalUriScheme+=(sender,e)=>{e.Cancel=true;};
            core.DownloadStarting+=(sender,e)=>{
                if(!Program.Own(e.DownloadOperation.Uri)){e.Cancel=true;return;}
                // Let the user pick an explicit path instead of silently placing a private
                // export into the default (possibly synchronized) Downloads folder.
                if(Program.Probe){e.Cancel=true;return;}
                CoreWebView2Deferral wait=e.GetDeferral();
                BeginInvoke((Action)delegate{
                    try{
                        using(var picker=new SaveFileDialog()){
                            picker.Title="保存训练台文件";picker.FileName=Path.GetFileName(e.ResultFilePath);
                            picker.OverwritePrompt=true;picker.CheckPathExists=true;
                            if(picker.ShowDialog(this)==DialogResult.OK)e.ResultFilePath=picker.FileName;
                            else e.Cancel=true;
                        }
                    }catch{e.Cancel=true;}
                    finally{wait.Complete();}
                });
            };
            core.ContainsFullScreenElementChanged+=(sender,e)=>SetFullScreen(core.ContainsFullScreenElement);
            core.ProcessFailed+=(sender,e)=>{
                if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Status("阅读窗口已停止","请重新连接，继续已保存的内容。",true);
            };
            core.NavigationCompleted+=async (sender,e)=>{
                if(IsDisposed)return;
                if(!e.IsSuccess){
                    if(e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)
                        Status("主机未响应","请确认学习主库和后台服务可用。",true);
                    return;
                }
                if(!Program.Own(core.Source))return;
                started=false;deadline.Stop();cover.Visible=false;
                if(!Program.Probe){page.Focus();Program.Result=0;}
                else if(!probing){probing=true;await CheckRendering(core);}
            };
            page.KeyDown+=(sender,e)=>{
                if(e.KeyCode==Keys.F11){e.Handled=true;BeginInvoke((Action)(()=>SetFullScreen(!full)));}
                else if(e.KeyCode==Keys.Escape&&full){e.Handled=true;BeginInvoke((Action)(()=>SetFullScreen(false)));}
            };
        }
        private async Task CheckRendering(CoreWebView2 core){
            try{
                string result="";
                for(int k=0;k<120;k++){
                    await Task.Delay(150);
                    if(IsDisposed)return;
                    result=await core.ExecuteScriptAsync("(function(){return !!(document.querySelector('.shell .ai-button') && document.querySelector('.surface') && document.documentElement.scrollWidth<=innerWidth+1 && location.hostname==='127.0.0.1')})()");
                    if(result=="true")break;
                }
                if(result!="true")throw new InvalidOperationException("UI not ready");
                await core.ExecuteScriptAsync("document.querySelector('.shell .ai-button').click()");
                await Task.Delay(480);
                result=await core.ExecuteScriptAsync("!!document.querySelector('.mode-list [aria-label=\"AI 主讲\"]') && document.querySelectorAll('.mode-list button').length===3");
                if(result!="true")throw new InvalidOperationException("Mode picker missing");
                if(Program.Own("https://example.invalid")||Program.Own("http://127.0.0.1:2/")||!Program.Own(Program.Origin+"/#today"))throw new InvalidOperationException("Navigation policy");
                await core.ExecuteScriptAsync("document.querySelector('.mode-list [aria-label=\"自主学习\"]').click()");
                await Task.Delay(250);
                if(Program.LinkProbe){
                    await core.ExecuteScriptAsync("location.hash='settings'");
                    for(int k=0;k<90;k++){
                        await Task.Delay(160);
                        result=await core.ExecuteScriptAsync("!!document.querySelector('.install-clients a[download]') && document.querySelectorAll('.pairdisplay img').length===2");
                        if(result=="true")break;
                    }
                    if(result!="true")throw new InvalidOperationException("Installer links missing");
                    Program.Receipt("settings","Linked desktop host, private QR and Android installer present",true);
                }
                // No screenshot or course body is written. The probe owns and revokes only its own session.
                await core.ExecuteScriptAsync("fetch('/api/logout',{method:'POST',headers:{'content-type':'application/json','x-cml':'1'},body:'{}'}).then(()=>document.title='CML:probe-complete')");
                for(int k=0;k<40&&core.DocumentTitle!="CML:probe-complete";k++)await Task.Delay(100);
                if(core.DocumentTitle!="CML:probe-complete")throw new InvalidOperationException("Session cleanup");
                Program.Receipt("render","Desktop, three modes, isolated profile, authorized origin and logout; WebView2 "+environment.BrowserVersionString,true);
                Program.Result=0;
            }catch(Exception e){Program.Receipt("render",e.GetType().Name+": "+e.Message,false);Program.Result=4;}
            finally{approvedClose=true;Close();}
        }
        private void Outside(string value){
            if(Program.Probe)return;
            Uri target;
            if(!Uri.TryCreate(value,UriKind.Absolute,out target)||target.UserInfo.Length>0||target.Host.Length==0||
                (target.Scheme!="https"&&target.Scheme!="http"))return;
            BeginInvoke((Action)delegate {
                if(MessageBox.Show(this,"即将在系统浏览器中打开 "+target.IdnHost+"，是否继续？",Program.Title,MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
                try{Process.Start(new ProcessStartInfo(target.AbsoluteUri){UseShellExecute=true});}catch{MessageBox.Show(this,"没有可用的系统浏览器。",Program.Title);}
            });
        }
        private void SetFullScreen(bool wanted){
            if(wanted==full)return;
            full=wanted;
            if(full){
                prior=WindowState;before=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                WindowState=FormWindowState.Normal;FormBorderStyle=FormBorderStyle.None;Bounds=Screen.FromControl(this).Bounds;
            }else{
                FormBorderStyle=FormBorderStyle.Sizable;Bounds=before;WindowState=prior;
            }
        }
        private async void ClosingWindow(object sender,FormClosingEventArgs e){
            if(approvedClose||Program.Probe||e.CloseReason!=CloseReason.UserClosing||page.CoreWebView2==null)return;
            e.Cancel=true;
            if(closing)return;
            closing=true;
            try{
                string ready=await page.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new Event('beforeunload',{cancelable:true}))");
                if(ready=="false"&&MessageBox.Show(this,"还有输入未同步。确定离开并放弃未保存的部分吗？",Program.Title,MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
                if(main)Program.Result=0;
                approvedClose=true;BeginInvoke((Action)Close);
            }catch{approvedClose=true;BeginInvoke((Action)Close);}
            finally{closing=false;}
        }
    }
}
