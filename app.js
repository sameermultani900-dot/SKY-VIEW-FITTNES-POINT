
async function createMember(event) {
  event.preventDefault();

  const resultBox = document.getElementById('memberResult');
  const form = document.getElementById('memberForm');
  const button = form.querySelector('button[type="submit"]');

  resultBox.textContent = 'Creating member...';
  resultBox.dataset.kind = 'info';

  const fullName = document.getElementById('memberName').value.trim();
  const pin = document.getElementById('memberPin').value;

  if (!fullName) {
    resultBox.textContent = 'Please enter member name.';
    return;
  }

  if (!/^\d{4}$/.test(pin)) {
    resultBox.textContent = 'PIN must be exactly 4 digits.';
    return;
  }

  busy(button, true, 'Please wait...', '＋ Create member');

  try {
    const result = await invokeMemberAuth({
      action: 'create_member',
      full_name: fullName,
      pin: pin
    });

    if (!result || result.success !== true || !result.member) {
      throw new Error(result?.error || 'Server did not confirm member creation.');
    }

    resultBox.dataset.kind = 'success';
    resultBox.textContent =
      `SUCCESS! Member ID: ${result.member.member_code} | Name: ${result.member.full_name}`;

    form.reset();

    await loadAdmin();

  } catch (error) {
    console.error('Create Member Error:', error);

    resultBox.dataset.kind = 'error';
    resultBox.textContent =
      'CREATE FAILED: ' + errText(error);

  } finally {
    busy(button, false, '', '＋ Create member');
  }
}
