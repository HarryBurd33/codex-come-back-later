"""Mount request progress above the local native editor or its approval surface."""
import hashlib
from dataclasses import dataclass


@dataclass(frozen=True)
class Composer:
    path: str
    source_hashes: tuple[str, ...]
    wrapper: str
    wrapper_end: str
    result: str
    react: str
    signals: str
    root_scope: str
    account: str
    conversations: str
    turns: str
    thread_id: str = "s"


_COMPOSERS = {
    "33106": Composer(
        "webview/assets/async/852088.3d517e9177.js",
        ("0f748f0ba8610aecfdee74c941c49227e1844dcb41649bca23f3323c4659ae3c",),
        "function um(e){let t,n,l,r=(0,a.c)(9),{children:s,conversationId:i}=e;",
        "l=r[8],l}function up(e)", "l",
        "p", "i", "E", "j", "I", "sH", "i",
    ),
    "30866": Composer(
        "webview/assets/async/993845.87872ed7a7.js",
        ("134ea1399523d400a2c98f89fbcb4318d954a71228820b3ef23a1d041d0d580f",),
        "function uh(e){let t,n,l,r=(0,a.c)(9),{children:i,conversationId:s}=e;",
        "l=r[8],l}function uf(e)", "l",
        "p", "s", "E", "j", "C", "iG",
    ),
    "27194": Composer(
        "webview/assets/async/486887.8844429c7e.js",
        (
            "b3105263cb15643ec4abe4aa7f96cf1f43ee56b7aa18c46dfe6ceb4b6a80a240",
            "e10eb625e97b0879646e84c3ea4d3a2e6a2838edcc4218099e3cd940402e91ea",
        ),
        "function cR(e){let t,n,r,i=(0,a.c)(9),{children:l,conversationId:s}=e;",
        "r=i[8],r}function c_(e)", "r",
        "f", "c", "D", "P", "S", "tY",
    ),
}

COMPOSER_PATHS = {build: spec.path for build, spec in _COMPOSERS.items()}


def _component(spec):
    # A selector and a separate component keep subscriptions alive across native
    # React Compiler cache hits. They only exist for a mounted local chat.
    return f"""
const __markerProgressSelector = (0,{spec.signals}.i1)({spec.root_scope}.u,(threadId,{{get}}) => {{
    const api = globalThis.__codexRequestProgress;
    if (!api) return null;
    const accountId = get({spec.account}.chatGptAuthenticatedAccountId$);
    const hostId = get({spec.conversations}.qX,threadId);
    if (!accountId || !hostId) return null;
    return api.readHostSnapshot(get,{{
        summary: {spec.conversations}.ok,
        turnKeys: {spec.turns}.M,
        turn: {spec.turns}.Ko,
        itemIds: {spec.turns}.hm,
        itemTypes: {spec.turns}.cC,
        item: {spec.turns}.mz,
        transcriptStatus: {spec.turns}.fl
    }},{{accountId,hostId,threadId}});
}});
function __MarkerRequestProgress({{threadId}}) {{
    const snapshot = (0,{spec.signals}._U)(__markerProgressSelector,threadId);
    return globalThis.__codexRequestProgress?.render({spec.react},snapshot) ?? null;
}}
"""


def transform(source: bytes, build: str) -> bytes:
    """Return a new chunk. Accept only reviewed source bytes and unique anchors."""
    spec = _COMPOSERS.get(build)
    if not spec or hashlib.sha256(source).hexdigest() not in spec.source_hashes:
        raise ValueError(f"Unreviewed request progress composer for build {build}")
    text = source.decode("utf-8")
    if text.count(spec.wrapper) != 1 or text.count(spec.wrapper_end) != 1:
        raise ValueError(f"Ambiguous progress composer wrapper for build {build}")
    # The wrapper supplies a scoped local conversation ID. Its original result
    # contains the native approvals, text editor, stop and queue controls.
    before, after = spec.wrapper_end.split("," + spec.result + "}", 1)
    mounted = (
        "(0,o.jsxs)(o.Fragment,{children:["
        f"{spec.thread_id}==null?null:(0,o.jsx)(__MarkerRequestProgress,{{threadId:{spec.thread_id}}},{spec.thread_id}),"
        + spec.result + "]})"
    )
    text = text.replace(spec.wrapper_end, before + "," + mounted + "}" + after)
    return text.replace(spec.wrapper, _component(spec) + spec.wrapper).encode("utf-8")
