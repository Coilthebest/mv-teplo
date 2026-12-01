'use strict';

async function sendOrderConfirmation(id, order, env, token) {
  if (order.test !== false || !order.confirmationEmail) return;
  if (!env.FEEDBACK_EMAIL_FROM || !token) throw Error('order_mail_configuration');
  const email = order.recipient.email;
  if (!/^[a-f0-9]{48}$/.test(id) || !email || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email)) {
    throw Error('order_mail_data');
  }
  const stateUrl = 'https://storage.yandexcloud.net/mv-teplo-hd/test-order-' + id + '-customer-email.json';
  async function stateRequest(method, condition, data) {
    return fetch(stateUrl, {
      method, redirect:'error', signal:AbortSignal.timeout(7000),
      headers:{Authorization:'Bearer ' + token, ...condition, ...(data ? {'Content-Type':'application/json'} : {})},
      body:data ? JSON.stringify(data) : undefined
    });
  }
  const previous = await stateRequest('GET');
  let condition = {'If-None-Match':'*'};
  if (previous.ok) {
    const state = await previous.json();
    if (state.messageId) return;
    if (state.leaseUntil > Date.now()) throw Error('order_mail_in_progress');
    const etag = previous.headers.get('etag');
    if (!etag) throw Error('order_mail_state_version');
    condition = {'If-Match':etag};
  } else {
    await previous.body?.cancel();
    if (previous.status !== 404) throw Error('order_mail_state_read');
  }
  const claim = await stateRequest('PUT', condition, {
    leaseUntil:Date.now() + 90000, claimId:require('node:crypto').randomUUID()
  });
  const etag = claim.headers.get('etag');
  await claim.body?.cancel();
  if (!claim.ok || !etag) throw Error('order_mail_claim');
  const number = id.slice(0,12).toUpperCase();
  const url = 'https://mv-teplo.ru/orders.html#' + number;
  const text = [
    'Здравствуйте!',
    'Спасибо, что выбрали мастерскую воспоминаний Teplo. Мы получили оплату за ваш заказ № ' + number + '.',
    'Посмотреть статус заказа: ' + url,
    'Номер заказа уже подставлен. Введите телефон, который вы указали при оформлении.',
    'Если у вас есть вопрос, напишите нам на zakaz@mv-teplo.ru и укажите номер заказа.',
    'С теплом,\nмастерская воспоминаний Teplo'
  ].join('\n\n');
  const result = await fetch('https://postbox.cloud.yandex.net/v2/email/outbound-emails', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{'X-YaCloud-SubjectToken':token, 'Content-Type':'application/json'},
    body:JSON.stringify({FromEmailAddress:env.FEEDBACK_EMAIL_FROM, Destination:{ToAddresses:[email]},
      Content:{Simple:{Subject:{Data:'Teplo · заказ № ' + number + ' оплачен', Charset:'UTF-8'},
        Body:{Text:{Data:text, Charset:'UTF-8'}}}}})
  });
  if (!result.ok) {
    await result.body?.cancel();
    throw Error('order_mail_service');
  }
  const {MessageId} = await result.json();
  if (!MessageId) throw Error('order_mail_acceptance');
  const saved = await stateRequest('PUT', {'If-Match':etag}, {messageId:MessageId});
  await saved.body?.cancel();
  if (!saved.ok) throw Error('order_mail_state_save');
}

module.exports = sendOrderConfirmation;
