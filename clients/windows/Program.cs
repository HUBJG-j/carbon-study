using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Diagnostics;
using System.Web.Script.Serialization;

[assembly:AssemblyTitle("碳基小模型训练台")]
[assembly:AssemblyDescription("Carbon Model Lab 桌面客户端")]
[assembly:AssemblyCompany("Carbon Model Lab")]
[assembly:AssemblyProduct("Carbon Model Lab")]
[assembly:AssemblyVersion("2.1.0.0")]
[assembly:AssemblyFileVersion("2.1.0.0")]

namespace CarbonModelLab {
    internal static class Program {
        internal static readonly string Local = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CarbonModelLab");
        internal static string HostRoot;
        internal static string Profile;
        internal static string Loader;
        internal static int Port=4178;
        internal static bool Probe;
        internal static int Result=1;
        internal static string ProbeFolder;
        internal static bool LinkProbe;
        internal static string Origin {get{return "http://127.0.0.1:"+Port;}}
        internal const string Title="碳基小模型训练台";
        [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
        [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hWnd,int command);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
        internal static byte[] Resource(string name){
            using(Stream stream=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)){
                if(stream==null)throw new InvalidDataException("Missing packaged resource");
                using(MemoryStream buffer=new MemoryStream()){stream.CopyTo(buffer);return buffer.ToArray();}
            }
        }
        static string Digest(byte[] bytes){
            using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
        }
        static Assembly Resolve(object sender,ResolveEventArgs args){
            string name=new AssemblyName(args.Name).Name;
            if(name!="Microsoft.Web.WebView2.Core"&&name!="Microsoft.Web.WebView2.WinForms")return null;
            return Assembly.Load(Resource(name+".dll"));
        }
        static void PrepareLoader(){
            byte[] expected=Resource("WebView2Loader.dll");
            string digest=Digest(expected);
            Loader=Path.Combine(Local,"runtime",digest.Substring(0,16));
            Directory.CreateDirectory(Loader);
            string file=Path.Combine(Loader,"WebView2Loader.dll");
            if(!File.Exists(file)){
                string temp=Path.Combine(Loader,Guid.NewGuid().ToString("N")+".tmp");
                File.WriteAllBytes(temp,expected);
                try{File.Move(temp,file);}catch(IOException){if(!File.Exists(file))throw;}
                finally{if(File.Exists(temp))File.Delete(temp);}
            }
            if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0||Digest(File.ReadAllBytes(file))!=digest)
                throw new InvalidDataException("WebView2 组件校验失败。");
        }
        static void ActivateExisting(){
            // A second explicit app launch reuses the user-owned window; never run this in verification.
            var self=Process.GetCurrentProcess();
            foreach(var p in Process.GetProcessesByName(self.ProcessName)){
                try{
                    if(p.Id==self.Id||p.MainWindowHandle==IntPtr.Zero||p.MainModule.FileName!=self.MainModule.FileName)continue;
                    if(IsIconic(p.MainWindowHandle))ShowWindowAsync(p.MainWindowHandle,9);
                    SetForegroundWindow(p.MainWindowHandle);break;
                }catch{ }
            }
        }
        internal static bool Own(string value){
            Uri u;
            return Uri.TryCreate(value,UriKind.Absolute,out u)&&u.Scheme=="http"&&u.Host=="127.0.0.1"
                &&u.UserInfo.Length==0&&u.Port==Port;
        }
        internal static void Receipt(string step,string detail,bool ok){
            if(!Probe)return;
            var record=new {stage=step,detail=detail,ok=ok,at=DateTime.UtcNow.ToString("o")};
            File.AppendAllText(Path.Combine(ProbeFolder,"report.jsonl"),new JavaScriptSerializer().Serialize(record)+Environment.NewLine,new UTF8Encoding(false));
        }
        private static void Configure(string[] args){
            LinkProbe=args.Length==1&&args[0]=="--probe-linked";
            Probe=LinkProbe||args.Length==2&&args[0]=="--probe";
            if(args.Length>0&&!Probe)throw new InvalidOperationException("不支持的启动参数。");
            string known=Path.Combine(Local,"host-root.txt");
            if(File.Exists(known)){
                string root=File.ReadAllText(known,Encoding.UTF8).Trim();
                if(!Path.IsPathRooted(root)||root.StartsWith(@"\\")||!File.Exists(Path.Combine(root,"scripts","desktop.pyw")))
                    throw new InvalidDataException("本机服务路径已变化，请重新关联训练台。");
                HostRoot=Path.GetFullPath(root);
                string config=Path.Combine(HostRoot,".runtime","config.json");
                if(File.Exists(config)){
                    var values=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(config,Encoding.UTF8));
                    int p;
                    if(!values.ContainsKey("port")||!int.TryParse(values["port"].ToString(),out p)||p<1024||p>65535)throw new InvalidDataException("本机端口不可用。");
                    Port=p;
                }
            }
            if(Probe){
                int p;
                if(!LinkProbe){
                    if(!int.TryParse(args[1],out p)||p<1024||p>65535)throw new InvalidDataException("Invalid smoke port");
                    Port=p;
                }else if(String.IsNullOrEmpty(HostRoot))throw new InvalidOperationException("No registered host.");
                ProbeFolder=Path.Combine(Local,"checks","check-"+Process.GetCurrentProcess().Id);
                Directory.CreateDirectory(ProbeFolder);
                Profile=Path.Combine(ProbeFolder,"profile");
            }else Profile=Path.Combine(Local,"desktop-webview");
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static void Run(){
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new StudyWindow(Origin+"/",true));
        }
        [STAThread] static int Main(string[] args){
            try{
                Configure(args);
                bool first;
                using(Mutex single=new Mutex(true,@"Local\CarbonModelLab.Desktop."+Port+(Probe?".Probe."+Process.GetCurrentProcess().Id:""),out first)){
                    if(!first&&!Probe){ActivateExisting();return 0;}
                    SetCurrentProcessExplicitAppUserModelID("CarbonModelLab.Study");
                    AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
                    PrepareLoader();
                    Run();
                }
                return Result;
            }catch(Exception e){
                if(Probe||args.Length!=0){
                    if(ProbeFolder!=null)Receipt("fatal",e.GetType().Name+" / "+e.HResult.ToString("X"),false);
                }else MessageBox.Show("无法启动桌面窗口，请检查本机服务和 Microsoft Edge WebView2 运行时。\n\n"+e.GetType().Name+" / "+e.HResult.ToString("X"),Title,MessageBoxButtons.OK,MessageBoxIcon.Warning);
                return 2;
            }
        }
    }
}
