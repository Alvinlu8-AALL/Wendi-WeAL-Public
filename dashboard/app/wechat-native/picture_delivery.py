"""One approved image, followed by at most its pre-bound caption. No recipient input."""
def send_picture(service,gate,message_id,file,caption=None):
    if caption is None:
        target,_=gate.consume(message_id,'[图片]')
    else:
        target=gate.consume_picture(message_id,caption)
    if service.send_image(target,str(file)) is not True:raise ValueError('send_unconfirmed')
    service._check_account(force=True)
    if caption is not None:gate.confirm_picture(message_id)

def send_caption(service,gate,message_id,text):
    service._check_account(force=True)
    target=gate.consume_picture_caption(message_id,text)
    if service.send_text(target,text) is not True:raise ValueError('send_unconfirmed')
    service._check_account(force=True)
