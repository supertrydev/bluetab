import { CryptoService } from './crypto-service';
import { PasswordManager } from './password-manager';
import type { TabGroup } from '@/types/models';

const group: TabGroup = { id: 'g', name: 'Trip', tabs: [], created: 1, modified: 1 };

it('needs 12 characters for a new archive password', async () => {
  await expect(PasswordManager.setupPasswordProtection(group, 'Abcdef-1234')).resolves.toMatchObject({ success: false });
  await expect(PasswordManager.setupPasswordProtection(group, 'Abcdef-12345')).resolves.toMatchObject({ success: true });
});

it('still opens an archive made with an 8-character password', async () => {
  const password = 'Abcd-123';
  const iterations = CryptoService.DEFAULT_ITERATIONS;
  const { encryptedData, iv, salt } = await CryptoService.encryptWithPassword(JSON.stringify(group), password, iterations);
  const { hash, salt: passwordSalt } = await CryptoService.hashPassword(password);

  await expect(PasswordManager.verifyPasswordAndDecrypt(encryptedData, password, {
    passwordProtected: true, passwordHash: hash, passwordSalt, encryptionSalt: salt, encryptionIv: iv,
    keyDerivationParams: { iterations, algorithm: 'PBKDF2' },
  })).resolves.toMatchObject({ success: true, data: group });
});
