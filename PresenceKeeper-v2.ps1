<#
PresenceKeeper.ps1
Local Windows activity helper.

Behavior:
- Runs for a defined period (default: 8 hours).
- Only generates activity after the workstation has been idle for the configured threshold.
- Sends an unused F15 key press.
- Nudges the mouse by 1 pixel and restores it immediately.
- Keeps Windows awake while active.
- Press Ctrl+Alt+Q at any time to stop immediately.
- No network access, Graph, Entra, Teams API, installer, or admin rights required.

USAGE EXAMPLES
--------------
Default 8 hours:
    powershell.exe -ExecutionPolicy Bypass -File .\PresenceKeeper.ps1

Run for 4 hours:
    powershell.exe -ExecutionPolicy Bypass -File .\PresenceKeeper.ps1 -DurationHours 4

Run for 90 minutes:
    powershell.exe -ExecutionPolicy Bypass -File .\PresenceKeeper.ps1 -DurationMinutes 90

Change idle threshold to 3 minutes and pulse every 4 minutes:
    powershell.exe -ExecutionPolicy Bypass -File .\PresenceKeeper.ps1 -IdleThresholdSeconds 180 -PulseIntervalSeconds 240

CANCEL
------
    Ctrl + Alt + Q
#>

[CmdletBinding()]
param(
    [ValidateRange(0, 168)]
    [double]$DurationHours = 8,

    [ValidateRange(0, 10080)]
    [int]$DurationMinutes = 0,

    [ValidateRange(30, 3600)]
    [int]$IdleThresholdSeconds = 180,

    [ValidateRange(30, 3600)]
    [int]$PulseIntervalSeconds = 240
)

$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class NativePresence
{
    [StructLayout(LayoutKind.Sequential)]
    public struct LASTINPUTINFO
    {
        public uint cbSize;
        public uint dwTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("kernel32.dll")]
    public static extern uint SetThreadExecutionState(uint esFlags);
}
"@

# Virtual-key constants
$VK_CONTROL = 0x11
$VK_MENU    = 0x12  # Alt
$VK_Q       = 0x51
$VK_F15     = 0x7E

# keybd_event flags
$KEYEVENTF_KEYUP = 0x0002

# SetThreadExecutionState flags
# Explicit UInt32 values prevent PowerShell from treating 0x80000000 as Int32.MinValue.
[uint32]$ES_CONTINUOUS      = 2147483648
[uint32]$ES_SYSTEM_REQUIRED = 1
[uint32]$ES_KEEP_AWAKE      = 2147483649

function Test-KeyDown {
    param([int]$VirtualKey)
    return (([NativePresence]::GetAsyncKeyState($VirtualKey) -band 0x8000) -ne 0)
}

function Test-CancelHotkey {
    return (
        (Test-KeyDown $VK_CONTROL) -and
        (Test-KeyDown $VK_MENU) -and
        (Test-KeyDown $VK_Q)
    )
}

function Get-IdleSeconds {
    $info = New-Object NativePresence+LASTINPUTINFO
    $info.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($info)

    if (-not [NativePresence]::GetLastInputInfo([ref]$info)) {
        return 0
    }

    # Environment.TickCount wraps approximately every 24.9 days.
    $now = [uint32]([Environment]::TickCount -band 0xFFFFFFFF)
    $elapsedMs = [uint32]($now - $info.dwTime)
    return [math]::Floor($elapsedMs / 1000)
}

function Send-ActivityPulse {
    # F15 press/release. F15 is typically unassigned on normal keyboards.
    [NativePresence]::keybd_event([byte]$VK_F15, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 25
    [NativePresence]::keybd_event([byte]$VK_F15, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)

    # One-pixel mouse nudge, immediately restored.
    $point = New-Object NativePresence+POINT
    if ([NativePresence]::GetCursorPos([ref]$point)) {
        $originalX = $point.X
        $originalY = $point.Y

        [void][NativePresence]::SetCursorPos($originalX + 1, $originalY)
        Start-Sleep -Milliseconds 30
        [void][NativePresence]::SetCursorPos($originalX, $originalY)
    }
}

$totalMinutes = if ($DurationMinutes -gt 0) {
    [double]$DurationMinutes
} else {
    $DurationHours * 60
}

if ($totalMinutes -le 0) {
    throw "Duration must be greater than zero."
}

$duration = [TimeSpan]::FromMinutes($totalMinutes)
$startTime = Get-Date
$endTime = $startTime.Add($duration)
$nextPulse = $startTime

# Tell Windows this process needs the system to remain awake.
[void][NativePresence]::SetThreadExecutionState($ES_KEEP_AWAKE)

Write-Host ""
Write-Host "============================================================"
Write-Host " Presence Keeper"
Write-Host "============================================================"
Write-Host (" Started:        {0}" -f $startTime.ToString("yyyy-MM-dd HH:mm:ss"))
Write-Host (" Stops:          {0}" -f $endTime.ToString("yyyy-MM-dd HH:mm:ss"))
Write-Host (" Idle threshold: {0} seconds" -f $IdleThresholdSeconds)
Write-Host (" Pulse interval: {0} seconds" -f $PulseIntervalSeconds)
Write-Host ""
Write-Host " CANCEL ANYTIME: Ctrl + Alt + Q"
Write-Host "============================================================"
Write-Host ""

try {
    while ((Get-Date) -lt $endTime) {

        if (Test-CancelHotkey) {
            Write-Host ""
            Write-Host "Cancel shortcut detected. Stopping."
            break
        }

        $now = Get-Date

        if ($now -ge $nextPulse) {
            $idleSeconds = Get-IdleSeconds

            if ($idleSeconds -ge $IdleThresholdSeconds) {
                Send-ActivityPulse
                Write-Host (
                    "[{0}] Activity pulse sent after {1}s idle." -f
                    $now.ToString("HH:mm:ss"),
                    $idleSeconds
                )
            }
            else {
                Write-Host (
                    "[{0}] User active ({1}s idle); pulse skipped." -f
                    $now.ToString("HH:mm:ss"),
                    $idleSeconds
                )
            }

            $nextPulse = $now.AddSeconds($PulseIntervalSeconds)
        }

        # Short polling interval keeps Ctrl+Alt+Q responsive.
        Start-Sleep -Milliseconds 250
    }
}
finally {
    # Restore normal Windows power behavior.
    [void][NativePresence]::SetThreadExecutionState([uint32]$ES_CONTINUOUS)

    Write-Host ""
    Write-Host "Presence Keeper stopped."
    Write-Host ("Finished: {0}" -f (Get-Date).ToString("yyyy-MM-dd HH:mm:ss"))
}
