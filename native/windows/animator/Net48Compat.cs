// Compatibility helpers for the hand-built net48 compiler used when no .NET SDK is installed.
using System.Runtime.InteropServices;

namespace DeepSeek.Cua.Animations;

/// <summary>Version check replacing OperatingSystem.IsWindowsVersionAtLeast on net48.</summary>
internal static class CuaWindowsVersion
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct OsVersionInfo
    {
        public int Size;
        public int Major;
        public int Minor;
        public int Build;
        public int Platform;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string? ServicePack;
        public ushort ServicePackMajor;
        public ushort ServicePackMinor;
        public ushort SuiteMask;
        public byte ProductType;
        public byte Reserved;
    }

    [DllImport("ntdll.dll", ExactSpelling = true)]
    private static extern int RtlGetVersion(ref OsVersionInfo version);

    internal static bool IsAtLeast(int major, int minor, int build)
    {
        var info = new OsVersionInfo { Size = Marshal.SizeOf<OsVersionInfo>() };
        if (RtlGetVersion(ref info) != 0) return false;
        if (info.Major != major) return info.Major > major;
        if (info.Minor != minor) return info.Minor > minor;
        return info.Build >= build;
    }
}
