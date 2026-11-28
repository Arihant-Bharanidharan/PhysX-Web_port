#ifndef PXW_CANTERA_H
#define PXW_CANTERA_H

/*
 * Native adapter for the real Cantera 3.2.0 stdio JSON bridge.
 *
 * This is a LANE B (OPERATION CHEM) artifact.  It is deliberately separate
 * from the orchestrator-owned shared contract (pxw_chemistry.h/.cpp).  A
 * proposed unified-API patch is documented in the lane report; it is NOT
 * applied to any shared contract file.
 *
 * The adapter owns a child process: the pinned Python interpreter running
 * bindings/cantera/pxw_cantera_bridge.py.  All scientific computation is
 * performed by the real Cantera C++ engine loaded by that child.  There is
 * no physics fallback in JavaScript or Python.
 */

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct PxwCantera PxwCantera;

/* One NDJSON response plus transport-level status. */
typedef struct PxwCanteraResult {
    char* json;   /* NUL-terminated raw response line; free with pxw_cantera_free_string */
    int   ok;     /* 1 when the response contained "ok":true (convenience only) */
    char* error;  /* NULL on success; otherwise a transport/adapter error */
} PxwCanteraResult;

typedef struct PxwCanteraConfig {
    const char* python;     /* pinned interpreter; NULL = built-in default */
    const char* bridge;     /* pxw_cantera_bridge.py path; NULL = default */
    const char* oracle;     /* PXW_CANTERA_ORACLE export; NULL = do not override */
    const char* transport;  /* PXW_CANTERA_TRANSPORT export; NULL = do not override */
    int timeout_ms;         /* per-request timeout; <=0 = 15000 */
} PxwCanteraConfig;

/* Open the bridge process.  A {"cmd":"ping"} handshake confirms Cantera
 * 3.2.0 before the handle is returned.  Returns NULL and sets *out_error on
 * failure. */
PxwCantera* pxw_cantera_open(const PxwCanteraConfig* cfg, char** out_error);

/* Send a polite shutdown and reap the child.  Safe to call on any handle. */
void pxw_cantera_close(PxwCantera* h);

void pxw_cantera_free_string(char* s);

/* Send one JSON request object; receive one NDJSON response line.
 * Returns 0 on success (out->json is set), nonzero on transport error
 * (out->error is set).  Semantic status is in the JSON itself. */
int pxw_cantera_request(PxwCantera* h, const char* request_json,
                        PxwCanteraResult* out);

/* Evidence accessors.  Strings are owned by the handle. */
const char* pxw_cantera_version(const PxwCantera* h);          /* Cantera version from handshake */
const char* pxw_cantera_adapter_version(void);                /* adapter implementation version */
int pxw_cantera_child_pid(const PxwCantera* h);               /* child PID, or -1 */
const char* pxw_cantera_stderr(const PxwCantera* h);          /* captured child stderr */

#ifdef __cplusplus
}
#endif

#endif /* PXW_CANTERA_H */
