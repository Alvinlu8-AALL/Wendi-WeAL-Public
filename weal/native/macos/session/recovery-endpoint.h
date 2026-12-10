#pragma once
#import "desktop-target.h"

// Private local endpoint keyed by kernel PID/birth time, never account IDs.
// A path is only discovery: caller still authenticates the live peer/code.
NSString *wealRecoverySocketPath(NSDictionary *instance, BOOL createDirectory);
int wealConnectRecoveryControl(WEALDesktopTarget *target);
// The client obtains this AppGroup URL from Foundation. A later companion may
// reuse only the directory recorded by its authenticated first connection.
NSString *wealRecoverySocketPathInDirectory(NSDictionary *instance, NSURL *directory, BOOL createDirectory);
int wealConnectRecoveryControlInDirectory(WEALDesktopTarget *target, NSURL *directory);
