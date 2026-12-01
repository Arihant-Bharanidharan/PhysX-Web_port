$ErrorActionPreference = 'Stop'

# Driver-level qualification probe only. This deliberately does not claim or
# exercise the PhysX native backend; it verifies CUDA Driver API execution on
# an installed device without compiling code or modifying host drivers.
$source = @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class CudaDriverProbe {
  [DllImport("nvcuda.dll", EntryPoint="cuInit")] static extern int Init(uint flags);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGetCount")] static extern int DeviceCount(out int count);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGet")] static extern int DeviceGet(out int device, int ordinal);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGetName")] static extern int DeviceName(StringBuilder name, int length, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceComputeCapability")] static extern int ComputeCapability(out int major, out int minor, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuCtxCreate_v2")] static extern int ContextCreate(out IntPtr context, uint flags, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuCtxDestroy_v2")] static extern int ContextDestroy(IntPtr context);
  [DllImport("nvcuda.dll", EntryPoint="cuMemAlloc_v2")] static extern int MemAlloc(out ulong pointer, ulong bytes);
  [DllImport("nvcuda.dll", EntryPoint="cuMemFree_v2")] static extern int MemFree(ulong pointer);
  [DllImport("nvcuda.dll", EntryPoint="cuMemcpyHtoD_v2")] static extern int CopyHtoD(ulong dst, IntPtr src, ulong bytes);
  [DllImport("nvcuda.dll", EntryPoint="cuMemcpyDtoH_v2")] static extern int CopyDtoH(IntPtr dst, ulong src, ulong bytes);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleLoadData")] static extern int ModuleLoad(out IntPtr module, IntPtr image);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleLoadDataEx")] static extern int ModuleLoadEx(out IntPtr module, IntPtr image, uint optionCount, uint[] options, IntPtr[] values);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleUnload")] static extern int ModuleUnload(IntPtr module);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleGetFunction")] static extern int ModuleGetFunction(out IntPtr fn, IntPtr module, [MarshalAs(UnmanagedType.LPStr)] string name);
  [DllImport("nvcuda.dll", EntryPoint="cuLaunchKernel")] static extern int Launch(IntPtr fn, uint gx, uint gy, uint gz, uint bx, uint by, uint bz, uint shared, IntPtr stream, IntPtr args, IntPtr extra);
  [DllImport("nvcuda.dll", EntryPoint="cuEventCreate")] static extern int EventCreate(out IntPtr evt, uint flags);
  [DllImport("nvcuda.dll", EntryPoint="cuEventRecord")] static extern int EventRecord(IntPtr evt, IntPtr stream);
  [DllImport("nvcuda.dll", EntryPoint="cuEventSynchronize")] static extern int EventSynchronize(IntPtr evt);
  [DllImport("nvcuda.dll", EntryPoint="cuEventElapsedTime")] static extern int EventElapsed(out float ms, IntPtr start, IntPtr stop);
  [DllImport("nvcuda.dll", EntryPoint="cuEventDestroy_v2")] static extern int EventDestroy(IntPtr evt);
  static void Ok(int result, string operation) { if (result != 0) throw new InvalidOperationException(operation + " failed with CUresult=" + result); }

  public static string Run() {
    const int n = 1024;
    IntPtr context = IntPtr.Zero, module = IntPtr.Zero, start = IntPtr.Zero, stop = IntPtr.Zero;
    ulong da = 0, db = 0, dc = 0;
    IntPtr image = IntPtr.Zero, pa = IntPtr.Zero, pb = IntPtr.Zero, pc = IntPtr.Zero, pn = IntPtr.Zero, args = IntPtr.Zero;
    try {
      Ok(Init(0), "cuInit");
      int count; Ok(DeviceCount(out count), "cuDeviceGetCount");
      if (count < 1) throw new InvalidOperationException("CUDA driver reports no devices");
      int device; Ok(DeviceGet(out device, 0), "cuDeviceGet");
      var name = new StringBuilder(256); Ok(DeviceName(name, name.Capacity, device), "cuDeviceGetName");
      int major, minor; Ok(ComputeCapability(out major, out minor, device), "cuDeviceComputeCapability");
      Ok(ContextCreate(out context, 0, device), "cuCtxCreate");

      var a = new float[n]; var b = new float[n]; var c = new float[n];
      for (int i = 0; i < n; i++) { a[i] = i * 0.25f; b[i] = 1000f - i * 0.5f; }
      var ha = GCHandle.Alloc(a, GCHandleType.Pinned); var hb = GCHandle.Alloc(b, GCHandleType.Pinned); var hc = GCHandle.Alloc(c, GCHandleType.Pinned);
      try {
        ulong bytes = (ulong)(n * sizeof(float));
        Ok(MemAlloc(out da, bytes), "cuMemAlloc(a)"); Ok(MemAlloc(out db, bytes), "cuMemAlloc(b)"); Ok(MemAlloc(out dc, bytes), "cuMemAlloc(c)");
        Ok(CopyHtoD(da, ha.AddrOfPinnedObject(), bytes), "cuMemcpyHtoD(a)");
        Ok(CopyHtoD(db, hb.AddrOfPinnedObject(), bytes), "cuMemcpyHtoD(b)");

        string ptx = ".version 6.4\n.target sm_75\n.address_size 64\n" +
          ".visible .entry vec_add(.param .u64 a,.param .u64 b,.param .u64 c,.param .u32 n){\n" +
          ".reg .pred %p; .reg .b32 %r<5>; .reg .b64 %d<7>; .reg .f32 %f<3>;\n" +
          "ld.param.u64 %d1,[a]; ld.param.u64 %d2,[b]; ld.param.u64 %d3,[c]; ld.param.u32 %r4,[n];\n" +
          "mov.u32 %r1,%ctaid.x; mov.u32 %r2,%ntid.x; mov.u32 %r3,%tid.x; mad.lo.u32 %r0,%r1,%r2,%r3;\n" +
          "setp.ge.u32 %p,%r0,%r4; @%p bra DONE; mul.wide.u32 %d4,%r0,4;\n" +
          "add.s64 %d1,%d1,%d4; add.s64 %d2,%d2,%d4; add.s64 %d3,%d3,%d4;\n" +
          "ld.global.f32 %f1,[%d1]; ld.global.f32 %f2,[%d2]; add.f32 %f0,%f1,%f2; st.global.f32 [%d3],%f0;\n" +
          "DONE: ret; }\n";
        image = Marshal.StringToHGlobalAnsi(ptx);
        IntPtr jitLog = Marshal.AllocHGlobal(4096), jitLogBytes = Marshal.AllocHGlobal(4);
        try {
          Marshal.WriteByte(jitLog, 0); Marshal.WriteInt32(jitLogBytes, 4096);
          int loadResult = ModuleLoadEx(out module, image, 2, new uint[] { 5, 6 }, new IntPtr[] { jitLog, jitLogBytes });
          if (loadResult != 0) throw new InvalidOperationException("cuModuleLoadDataEx(PTX) failed with CUresult=" + loadResult + ": " + Marshal.PtrToStringAnsi(jitLog));
        } finally { Marshal.FreeHGlobal(jitLogBytes); Marshal.FreeHGlobal(jitLog); }
        IntPtr fn; Ok(ModuleGetFunction(out fn, module, "vec_add"), "cuModuleGetFunction");

        pa = Marshal.AllocHGlobal(8); pb = Marshal.AllocHGlobal(8); pc = Marshal.AllocHGlobal(8); pn = Marshal.AllocHGlobal(4); args = Marshal.AllocHGlobal(IntPtr.Size * 4);
        Marshal.WriteInt64(pa, unchecked((long)da)); Marshal.WriteInt64(pb, unchecked((long)db)); Marshal.WriteInt64(pc, unchecked((long)dc)); Marshal.WriteInt32(pn, n);
        Marshal.WriteIntPtr(args, 0, pa); Marshal.WriteIntPtr(args, IntPtr.Size, pb); Marshal.WriteIntPtr(args, IntPtr.Size * 2, pc); Marshal.WriteIntPtr(args, IntPtr.Size * 3, pn);
        Ok(EventCreate(out start, 0), "cuEventCreate(start)"); Ok(EventCreate(out stop, 0), "cuEventCreate(stop)");
        Ok(EventRecord(start, IntPtr.Zero), "cuEventRecord(start)");
        var wall = Stopwatch.StartNew();
        Ok(Launch(fn, 4, 1, 1, 256, 1, 1, 0, IntPtr.Zero, args, IntPtr.Zero), "cuLaunchKernel(vec_add)");
        Ok(EventRecord(stop, IntPtr.Zero), "cuEventRecord(stop)");
        Ok(EventSynchronize(stop), "cuEventSynchronize(stop)"); wall.Stop();
        float gpuMs; Ok(EventElapsed(out gpuMs, start, stop), "cuEventElapsedTime");
        Ok(CopyDtoH(hc.AddrOfPinnedObject(), dc, bytes), "cuMemcpyDtoH(c)");
        for (int i = 0; i < n; i++) if (Math.Abs(c[i] - (a[i] + b[i])) > 1e-5f) throw new InvalidOperationException("CUDA vector-add mismatch at " + i);
        return "{\"device\":\"" + name.ToString().Replace("\\", "\\\\").Replace("\"", "\\\"") + "\",\"computeCapability\":\"" + major + "." + minor + "\",\"elements\":" + n + ",\"gpuKernelMs\":" + gpuMs.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"launchToCompletionMs\":" + wall.Elapsed.TotalMilliseconds.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"verified\":true}";
      } finally { ha.Free(); hb.Free(); hc.Free(); }
    } finally {
      if (stop != IntPtr.Zero) EventDestroy(stop); if (start != IntPtr.Zero) EventDestroy(start);
      if (module != IntPtr.Zero) ModuleUnload(module);
      if (dc != 0) MemFree(dc); if (db != 0) MemFree(db); if (da != 0) MemFree(da);
      if (context != IntPtr.Zero) ContextDestroy(context);
      foreach (IntPtr p in new[] { args, pn, pc, pb, pa, image }) if (p != IntPtr.Zero) Marshal.FreeHGlobal(p);
    }
  }
}
'@

Add-Type -TypeDefinition $source -Language CSharp
$result = [CudaDriverProbe]::Run()
Write-Output $result
Write-Output 'PHYSX_CUDA_DRIVER_KERNEL_PROBE_PASS'
