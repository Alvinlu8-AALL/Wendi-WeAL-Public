#if defined(__arm64__)
.text
.p2align 2
.globl _fixtureNetworkConstructor
_fixtureNetworkConstructor:
    stp x29, x30, [sp, #-16]!
    mov x29, sp
.globl _fixtureNetworkCall
_fixtureNetworkCall:
    bl _fixtureFinalize
    ldp x29, x30, [sp], #16
    ret
#endif
