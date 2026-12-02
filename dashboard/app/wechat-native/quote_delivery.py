"""Wendi v1 extension point for a bundled, background-only quote sender."""
from policy import chunks


def provider_for(service):
    # An adapter is registered by trusted backend code after it checks its build.
    adapter = getattr(service, 'wendi_quote_v1', None)
    if (adapter is None or getattr(adapter, 'background_only', False) is not True
            or not callable(getattr(adapter, 'send', None))):
        return None
    return adapter


def send_current_quote(service, gate, message_id, text):
    adapter = provider_for(service)
    if adapter is None:
        raise ValueError('quote_unavailable')
    if service.self_wxid != gate.account:
        raise ValueError('account_mismatch')
    if len(chunks(text)) != 1:
        raise ValueError('invalid_reply')
    # The target is always derived from the accepted incoming message. Neither
    # the renderer nor the model supplies an address or an arbitrary quote id.
    chat, parts = gate.consume(message_id, text)
    receipt = adapter.send(account=gate.account, chat=chat,
                           original_id=str(message_id), text=parts[0])
    if not isinstance(receipt, dict) or receipt.get('native_confirmed') is not True or any(
        receipt.get(key) != value for key, value in
        [('account', gate.account), ('chat', chat), ('original_id', str(message_id))]
    ):
        raise ValueError('send_unconfirmed')
