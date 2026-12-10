// Development-only. The checker accepts only a sibling running this exact fixture executable.
#import "mac-package/weal-desktop-instance.h"
#import <unistd.h>
#import <stdio.h>
#import <string.h>

// This process owns both simulated logins and serializes switching and delivery.
static int serveLogins(void) {
    NSString *account = @"wxid_example_self";
    NSString *login = NSUUID.UUID.UUIDString.lowercaseString;
    NSMutableArray *deliveries = [NSMutableArray array];
    char line[32768];
    while (fgets(line, sizeof(line), stdin)) {
        @autoreleasepool {
            NSData *data = [NSData dataWithBytes:line length:strlen(line)];
            NSDictionary *request = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
            if (![request isKindOfClass:NSDictionary.class]) return 2;
            NSString *op = request[@"op"];
            BOOL accepted = NO, accountAndChatMatch = NO;
            if ([op isEqualToString:@"switch"]) {
                account = [account isEqualToString:@"wxid_example_self"] ? @"wxid_fixture_other" : @"wxid_example_self";
                login = NSUUID.UUID.UUIDString.lowercaseString;
            } else if ([op isEqualToString:@"submit"]) {
                NSDictionary *body = request[@"body"];
                NSString *chat = body[@"conversation_id"];
                BOOL target = [chat isEqualToString:@"wxid_example_peer"] ||
                    ([chat isEqualToString:@"example_group@chatroom"] && [body[@"server_id"] isEqual:@"491"]);
                accountAndChatMatch = target && [body[@"self_id"] isEqual:account];
                accepted = accountAndChatMatch && [body[@"login_session_id"] isEqual:login];
                if (accepted) [deliveries addObject:@{@"chat":chat, @"text":body[@"text"]}];
            } else if (![op isEqualToString:@"state"]) return 2;
            NSDictionary *state = @{@"pid":@(getpid()), @"started_us":@(wealProcessStartMicros(getpid())),
                @"self_id":account, @"login_session_id":login, @"accepted":@(accepted), @"account_and_chat_match":@(accountAndChatMatch), @"deliveries":deliveries};
            NSData *json = [NSJSONSerialization dataWithJSONObject:state options:0 error:NULL];
            if (!json || fwrite(json.bytes, 1, json.length, stdout) != json.length) return 2;
            putchar('\n'); fflush(stdout);
        }
    }
    return 0;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc == 2 && strcmp(argv[1], "--login-fixture") == 0) return serveLogins();
        if (argc == 1) {
            printf("{\"pid\":%d,\"started_us\":%llu}\n", getpid(), wealProcessStartMicros(getpid()));
            fflush(stdout);
            (void)getchar();
            return 0;
        }
        if (argc != 3) return 2;
        pid_t pid = (pid_t)atoi(argv[1]);
        uint64_t start = strtoull(argv[2], NULL, 10);
        struct proc_bsdinfo info = {0};
        char ownPath[PROC_PIDPATHINFO_MAXSIZE], targetPath[PROC_PIDPATHINFO_MAXSIZE];
        BOOL sibling = pid > 1 && proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info) &&
            info.pbi_ppid == (uint32_t)getppid() && proc_pidpath(getpid(), ownPath, sizeof(ownPath)) > 0 &&
            proc_pidpath(pid, targetPath, sizeof(targetPath)) > 0 && strcmp(ownPath, targetPath) == 0;
        BOOL fixture = sibling && wealProcessMatchesInstance(pid, start, CFSTR("identifier \"org.weal.test.desktop-instance\""));
        BOOL official = sibling && wealProcessMatchesInstance(pid, start, WEAL_WECHAT_REQUIREMENT);
        printf("{\"fixture\":%s,\"official\":%s}\n", fixture ? "true" : "false", official ? "true" : "false");
        return 0;
    }
}
