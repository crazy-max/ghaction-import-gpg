import addressparser from 'addressparser';
import * as openpgp from 'openpgp';

export interface PrivateKey {
  fingerprint: string;
  keyID: string;
  name: string;
  email: string;
  hasEmail(email: string): Promise<boolean>;
  creationTime: Date;
}

export interface KeyPair {
  publicKey: string;
  privateKey: string;
}

export const readPrivateKey = async (key: string, fingerprint?: string): Promise<PrivateKey> => {
  const privateKey = await openpgp.readKey({
    armoredKey: (await isArmored(key)) ? key : Buffer.from(key, 'base64').toString()
  });

  if (fingerprint && !privateKey.getKeys().some(candidate => candidate.getFingerprint().toUpperCase() === fingerprint.toUpperCase())) {
    throw new Error(`Fingerprint ${fingerprint} does not belong to the supplied GPG key`);
  }

  const address = await privateKey.getPrimaryUser().then(primaryUser => {
    return addressparser(primaryUser.user.userID?.userID)[0];
  });

  return {
    fingerprint: privateKey.getFingerprint().toUpperCase(),
    keyID: privateKey.getKeyID().toHex().toUpperCase(),
    name: address.name,
    email: address.address,
    async hasEmail(email) {
      if (email === address.address) {
        return true;
      }
      // Filtering by email also verifies the matching UID's self-certification and revocation status.
      try {
        await privateKey.getPrimaryUser(undefined, {email});
        return true;
      } catch {
        return false;
      }
    },
    creationTime: privateKey.getCreationTime()
  };
};

export const generateKeyPair = async (name: string, email: string, passphrase: string, type?: 'ecc' | 'rsa'): Promise<KeyPair> => {
  const keyPair = await openpgp.generateKey({
    userIDs: [{name: name, email: email}],
    passphrase: passphrase,
    type: type
  });

  return {
    publicKey: keyPair.publicKey.replace(/\r\n/g, '\n').trim(),
    privateKey: keyPair.privateKey.replace(/\r\n/g, '\n').trim()
  };
};

export const isArmored = async (text: string): Promise<boolean> => {
  return text.trimStart().startsWith('---');
};
