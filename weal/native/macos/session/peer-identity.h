#pragma once
#import <Foundation/Foundation.h>

// Code/process identity only; no account or session identity is inferred here.
NSDictionary *wealOwnCompanionIdentity(void);
BOOL wealCompanionIdentityValid(NSDictionary *identity);
BOOL wealConnectedPeerMatchesIdentity(int socket, NSDictionary *identity);
BOOL wealCaptureInvitationValid(NSDictionary *invitation);
