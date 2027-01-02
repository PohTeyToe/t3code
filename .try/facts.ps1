Get-CimInstance Win32_OperatingSystem | Format-List Caption,Version,TotalVisibleMemorySize,FreePhysicalMemory
(Get-CimInstance Win32_Processor).Name; (Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
Get-Service WinDefend,WdNisSvc | Format-Table -AutoSize
Get-MpComputerStatus | Format-List AMRunningMode,AMServiceEnabled,AntivirusEnabled,RealTimeProtectionEnabled,AMProductVersion,AMEngineVersion,AntivirusSignatureLastUpdated,IsTamperProtected
Get-MpPreference | Format-List DisableRealtimeMonitoring,ExclusionPath,ExclusionProcess,ScanAvgCPULoadFactor,DisableArchiveScanning,EnableLowCpuPriority,ScanOnlyIfIdleEnabled
Get-CimInstance Win32_PageFileUsage | Format-List Name,AllocatedBaseSize
Get-PhysicalDisk | Format-Table -AutoSize
