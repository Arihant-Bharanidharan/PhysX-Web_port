$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class M31CCudaProbe {
  [DllImport("nvcuda.dll", EntryPoint="cuInit")] static extern int Init(uint flags);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGetCount")] static extern int DeviceCount(out int count);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGet")] static extern int DeviceGet(out int device, int ordinal);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceGetName", CharSet=CharSet.Ansi)] static extern int DeviceName(StringBuilder name, int length, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuDeviceComputeCapability")] static extern int Capability(out int major, out int minor, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuCtxCreate_v2")] static extern int ContextCreate(out IntPtr context, uint flags, int device);
  [DllImport("nvcuda.dll", EntryPoint="cuCtxDestroy_v2")] static extern int ContextDestroy(IntPtr context);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleLoadData", CharSet=CharSet.Ansi)] static extern int ModuleLoad(out IntPtr module, [MarshalAs(UnmanagedType.LPStr)] string image);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleGetFunction", CharSet=CharSet.Ansi)] static extern int ModuleFunction(out IntPtr function, IntPtr module, string name);
  [DllImport("nvcuda.dll", EntryPoint="cuModuleUnload")] static extern int ModuleUnload(IntPtr module);
  [DllImport("nvcuda.dll", EntryPoint="cuMemAlloc_v2")] static extern int MemAlloc(out ulong pointer, UIntPtr size);
  [DllImport("nvcuda.dll", EntryPoint="cuMemFree_v2")] static extern int MemFree(ulong pointer);
  [DllImport("nvcuda.dll", EntryPoint="cuMemcpyHtoD_v2")] static extern int CopyHtoD(ulong dst, IntPtr src, UIntPtr size);
  [DllImport("nvcuda.dll", EntryPoint="cuMemcpyDtoH_v2")] static extern int CopyDtoH(IntPtr dst, ulong src, UIntPtr size);
  [DllImport("nvcuda.dll", EntryPoint="cuLaunchKernel")] static extern int Launch(IntPtr function, uint gx, uint gy, uint gz, uint bx, uint by, uint bz, uint shared, IntPtr stream, IntPtr parameters, IntPtr extra);
  [DllImport("nvcuda.dll", EntryPoint="cuCtxSynchronize")] static extern int Synchronize();

  static void Check(string operation, int status) {
    if (status != 0) throw new InvalidOperationException(operation + " returned CUDA driver status " + status);
  }

  public static string Run() {
    Check("cuInit", Init(0));
    int count; Check("cuDeviceGetCount", DeviceCount(out count));
    if (count < 1) throw new InvalidOperationException("CUDA driver reported no devices");
    int device; Check("cuDeviceGet", DeviceGet(out device, 0));
    var name = new StringBuilder(256); Check("cuDeviceGetName", DeviceName(name, name.Capacity, device));
    int major, minor; Check("cuDeviceComputeCapability", Capability(out major, out minor, device));
    IntPtr context; Check("cuCtxCreate", ContextCreate(out context, 0, device));
    IntPtr module = IntPtr.Zero;
    ulong dOut = 0, dA = 0, dB = 0;
    IntPtr pOut = IntPtr.Zero, pA = IntPtr.Zero, pB = IntPtr.Zero, pN = IntPtr.Zero, parameters = IntPtr.Zero;
    GCHandle pinA = default(GCHandle), pinB = default(GCHandle), pinOut = default(GCHandle);
    try {
      string ptx = @".version 6.4
.target sm_75
.address_size 64
.visible .entry add_kernel(.param .u64 out,.param .u64 a,.param .u64 b,.param .u32 n) {
.reg .pred %p1; .reg .b32 %r<5>; .reg .b64 %rd<8>; .reg .f32 %f<4>;
ld.param.u64 %rd1,[out]; ld.param.u64 %rd2,[a]; ld.param.u64 %rd3,[b]; ld.param.u32 %r4,[n];
mov.u32 %r1,%ctaid.x; shl.b32 %r2,%r1,8; mov.u32 %r3,%tid.x; add.u32 %r2,%r2,%r3;
setp.ge.u32 %p1,%r2,%r4; @%p1 bra DONE;
mul.wide.u32 %rd4,%r2,4; add.u64 %rd5,%rd2,%rd4; add.u64 %rd6,%rd3,%rd4; add.u64 %rd7,%rd1,%rd4;
ld.global.f32 %f1,[%rd5]; ld.global.f32 %f2,[%rd6]; add.f32 %f3,%f1,%f2; st.global.f32 [%rd7],%f3;
DONE: ret;
}";
      Check("cuModuleLoadData", ModuleLoad(out module, ptx));
      IntPtr function; Check("cuModuleGetFunction", ModuleFunction(out function, module, "add_kernel"));
      const int n = 256;
      var a = new float[n]; var b = new float[n]; var output = new float[n];
      for (int i = 0; i < n; i++) { a[i] = i * 0.25f; b[i] = 1000f - i * 0.5f; }
      pinA = GCHandle.Alloc(a, GCHandleType.Pinned); pinB = GCHandle.Alloc(b, GCHandleType.Pinned); pinOut = GCHandle.Alloc(output, GCHandleType.Pinned);
      var bytes = new UIntPtr((ulong)(n * sizeof(float)));
      Check("cuMemAlloc(a)", MemAlloc(out dA, bytes)); Check("cuMemAlloc(b)", MemAlloc(out dB, bytes)); Check("cuMemAlloc(out)", MemAlloc(out dOut, bytes));
      Check("cuMemcpyHtoD(a)", CopyHtoD(dA, pinA.AddrOfPinnedObject(), bytes)); Check("cuMemcpyHtoD(b)", CopyHtoD(dB, pinB.AddrOfPinnedObject(), bytes));
      pOut = Marshal.AllocHGlobal(8); pA = Marshal.AllocHGlobal(8); pB = Marshal.AllocHGlobal(8); pN = Marshal.AllocHGlobal(4); parameters = Marshal.AllocHGlobal(IntPtr.Size * 4);
      Marshal.WriteInt64(pOut, unchecked((long)dOut)); Marshal.WriteInt64(pA, unchecked((long)dA)); Marshal.WriteInt64(pB, unchecked((long)dB)); Marshal.WriteInt32(pN, n);
      Marshal.WriteIntPtr(parameters, 0, pOut); Marshal.WriteIntPtr(parameters, IntPtr.Size, pA); Marshal.WriteIntPtr(parameters, IntPtr.Size * 2, pB); Marshal.WriteIntPtr(parameters, IntPtr.Size * 3, pN);
      Check("cuLaunchKernel", Launch(function, 1, 1, 1, 256, 1, 1, 0, IntPtr.Zero, parameters, IntPtr.Zero));
      Check("cuCtxSynchronize", Synchronize()); Check("cuMemcpyDtoH", CopyDtoH(pinOut.AddrOfPinnedObject(), dOut, bytes));
      for (int i = 0; i < n; i++) if (Math.Abs(output[i] - (a[i] + b[i])) > 1e-5f) throw new InvalidOperationException("CUDA vector-add mismatch at element " + i);
      return "device=" + name + " capability=" + major + "." + minor + " elements=" + n + " float32Parity=exact";
    } finally {
      if (parameters != IntPtr.Zero) Marshal.FreeHGlobal(parameters);
      foreach (var pointer in new[] { pOut, pA, pB, pN }) if (pointer != IntPtr.Zero) Marshal.FreeHGlobal(pointer);
      if (pinA.IsAllocated) pinA.Free(); if (pinB.IsAllocated) pinB.Free(); if (pinOut.IsAllocated) pinOut.Free();
      if (dA != 0) MemFree(dA); if (dB != 0) MemFree(dB); if (dOut != 0) MemFree(dOut);
      if (module != IntPtr.Zero) ModuleUnload(module);
      ContextDestroy(context);
    }
  }
}
"@

$result = [M31CCudaProbe]::Run()
Write-Output "PHYSX_CUDA_DRIVER_KERNEL_PASS $result"
